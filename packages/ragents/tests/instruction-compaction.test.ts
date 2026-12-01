import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Type, type TSchema } from "typebox";
import { fauxAssistantMessage, fauxToolCall, type AssistantMessage, type Context, type ModelCompaction } from "@ragents/ai";
import { TurnScheduler } from "../src/agents/scheduler.ts";
import { AgentLoopDriver } from "../src/drivers/agent.ts";
import { AgentRuntimeManager } from "../src/drivers/agent-runtime.ts";
import { Journal } from "../src/runtime/journal.ts";
import { Orchestration } from "../src/runtime/orchestration.ts";
import { harnessOver, hooksOf, isSummary, journalHarness, nativeTool, scriptedRuntime, turnOf, withTokens } from "./agent-runtime-fixture.ts";
import { agentToolNaming, allGrants, catalog, noUsage, postTo, setupRun, testServices, textStep } from "./support.ts";

const limits = { threshold: 3_000, keepRecentTokens: 200, summaryTokens: 800 };
const enabled = { ...limits, onInstructionChange: true };
const checkpointsOf = (harness: ReturnType<typeof journalHarness>) =>
    harness.runtime.events(harness.runId).filter((event) => event.type === "context.compacted");

const fixture = (t: TestContext, respond: (context: Context) => AssistantMessage, options: {
    directory?: string;
    compaction?: ModelCompaction;
    resolveHooks?: ReturnType<typeof hooksOf>;
} = {}) => {
    const calls: Context[] = [];
    const setup = scriptedRuntime("instructions", (context) => {
        calls.push({ ...context, messages: structuredClone(context.messages) });
        return respond(context);
    }, options.compaction ?? enabled);
    const harness = journalHarness(setup.selection, options.directory);
    const manager = new AgentRuntimeManager({ modelRuntime: setup.modelRuntime, ...(options.resolveHooks ? { resolveHooks: options.resolveHooks } : {}) });
    t.after(async () => { await manager.shutdown(); harness.journal.close(); setup.faux.unregister(); });
    return { ...setup, harness, manager, calls };
};

test("changed role text, tool description or schema compacts even a short history; equivalent tools and volatile turn data keep it", async (t) => {
    let note = 0;
    const { harness, manager, calls } = fixture(t, (context) => fauxAssistantMessage(isSummary(context)
        ? "The previous instructions and conversation were summarized." : "Answer."), {
        resolveHooks: hooksOf({ id: "test.note", beforeModelCall: () => `Note for call ${++note}.` }),
    });
    const first = Type.Object({ source: Type.Optional(Type.String()), target: Type.Optional(Type.String()) });
    const reordered = Type.Object({ target: Type.Optional(Type.String()), source: Type.Optional(Type.String()) });
    const revised = Type.Object({ source: Type.Optional(Type.Integer()), target: Type.Optional(Type.String()) });
    const send = async (label: string, systemPrompt: string, description: string, schema: TSchema = first, reverse = false) => {
        const tools = [{ ...nativeTool("lookup", description), schema }, nativeTool("count")];
        if (reverse) tools.reverse();
        assert.equal((await turnOf(harness, manager, label, { systemPrompt, tools, orientation: `Roster for ${label}` })).result.failure, null);
    };
    await send("First message", "First role.", "Read.");
    await send("Second message", "First role.", "Read.", reordered, true);
    assert.deepEqual(calls.map(isSummary), [false, false]);
    assert.match(JSON.stringify(calls[1]!.messages), /First message/);
    await send("Third message", "New role.", "Read.");
    await send("Fourth message", "New role.", "Read carefully.");
    await send("Fifth message", "New role.", "Read carefully.", revised);
    assert.deepEqual(calls.map(isSummary), [false, false, true, false, true, false, true, false]);
    assert.match(calls[2]!.systemPrompt!, /New role/);
    assert.doesNotMatch(calls[2]!.systemPrompt!, /First role/);
    assert.match(calls[2]!.systemPrompt!, /paraphrase/i);
    assert.match(calls[2]!.systemPrompt!, /artifacts.*name, purpose, and current state/i);
    assert.match(calls[2]!.systemPrompt!, /do not copy code, formulas, commands, or syntax verbatim/i);
    const events = harness.runtime.events(harness.runId);
    const fingerprints = events.filter((event) => event.type === "model.input.presented").map((event) => event.payload.instructionFingerprint);
    for (const hash of fingerprints) assert.match(hash!, /^[a-f0-9]{64}$/);
    assert.deepEqual(events.filter((event) => event.type === "model.step.completed").map((event) => event.payload.instructionFingerprint), fingerprints);
    assert.equal(fingerprints[0], fingerprints[1]);
    assert.equal(new Set(fingerprints).size, 4);
    assert.doesNotMatch(JSON.stringify(calls), /instructionFingerprint/);
    assert.deepEqual(checkpointsOf(harness).map((event) => event.payload.reason), Array(3).fill("instructions-changed"));
    assert.deepEqual(checkpointsOf(harness).map((checkpoint) => checkpoint.payload.firstKeptEventId),
        events.filter((event) => event.type === "model.input.presented").slice(2).map((event) => event.eventId));
    assert.doesNotMatch(JSON.stringify(calls.at(-1)!.messages), /First message|Second message|Third message|Fourth message/);
    assert.match(JSON.stringify(calls.at(-1)!.messages), /Fifth message/);
});

test("a legacy turn without a fingerprint establishes no change; the next known change covers legacy messages too", async (t) => {
    const { harness, manager, calls } = fixture(t, (context) => fauxAssistantMessage(isSummary(context) ? "Checkpoint." : "Answer."));
    const legacy = harness.request("Legacy request");
    legacy.recordContext({ kind: "input", inputId: legacy.input.id, content: legacy.prompt });
    legacy.recordContext({ kind: "step", step: textStep("Legacy reply") });
    harness.finish(legacy, { failure: null, usage: noUsage() });
    assert.equal((await turnOf(harness, manager, "First known", { systemPrompt: "Role A." })).result.failure, null);
    assert.deepEqual(calls.map(isSummary), [false]);
    assert.match(JSON.stringify(calls[0]!.messages), /Legacy reply/);
    assert.equal((await turnOf(harness, manager, "Next", { systemPrompt: "Role B." })).result.failure, null);
    assert.deepEqual(calls.map(isSummary), [false, true, false]);
    assert.match(JSON.stringify(calls[1]!.messages), /Legacy reply/);
    assert.doesNotMatch(JSON.stringify(calls[2]!.messages), /Legacy reply|First known/);
});

test("a failed instruction summary fails the turn before dispatch and a later input retries after journal restart", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "ragents-instructions-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    let fail = true;
    const { harness, manager, modelRuntime, selection, calls } = fixture(t, (context) => isSummary(context)
        ? fail ? fauxAssistantMessage("Partial.", { stopReason: "length" }) : fauxAssistantMessage("Complete checkpoint.")
        : fauxAssistantMessage("Model reply."), { directory });
    let role = "Old role.";
    const driver = { kind: "agent" as const, runTurn: manager.runTurn.bind(manager) };
    const scheduler = new TurnScheduler(harness.runtime, harness.journal, {
        catalog, drivers: { agent: driver }, modelSelection: () => selection, basePrompt: () => role,
    });
    const view = harness.runtime.view(harness.runId);
    scheduler.start();
    try {
        postTo(harness.runtime, view, harness.agentId, "original", "Original task");
        await scheduler.waitForIdle();
        role = "Changed role.";
        postTo(harness.runtime, view, harness.agentId, "changed", "Updated task");
        await scheduler.waitForIdle();
        const turns = harness.runtime.view(harness.runId).turns;
        assert.deepEqual(turns.map((turn) => turn.status), ["completed", "failed"]);
        const notice = harness.runtime.events(harness.runId).findLast((event) => event.type === "runtime.output.recorded");
        assert.match(notice!.payload.text, /instruction/i);
        assert.match(notice!.payload.text, /limit|length/i);
        assert.deepEqual(calls.map(isSummary), [false, true]);
        assert.equal(checkpointsOf(harness).length, 0);
    } finally {
        await scheduler.stop();
        await manager.shutdown();
    }
    harness.journal.close();
    fail = false;
    const ids = testServices(13);
    const services = { ...ids, newId: (kind: string) => `next-${ids.newId(kind)}` };
    const journal = new Journal(directory, services);
    const restored = harnessOver(selection, journal, new Orchestration(journal, services), harness.runId, harness.agentId, "restart-");
    const fresh = new AgentRuntimeManager({ modelRuntime });
    try {
        assert.equal((await turnOf(restored, fresh, "Retry task", { systemPrompt: "Changed role." })).result.failure, null);
        assert.deepEqual(calls.map(isSummary), [false, true, true, false]);
        assert.equal(checkpointsOf(restored).length, 1);
        assert.match(JSON.stringify(calls.at(-1)!.messages), /Complete checkpoint/);
        assert.doesNotMatch(JSON.stringify(calls.at(-1)!.messages), /Original task/);
    } finally {
        await fresh.shutdown();
        journal.close();
    }
});

test("the instruction checkpoint supersedes a token checkpoint, its pinned original and recent messages", async (t) => {
    let steps = 0;
    let changed = false;
    let forceBudget = false;
    let pin: string | undefined;
    const { harness, manager, calls } = fixture(t, (context) => {
        if (isSummary(context)) return fauxAssistantMessage(changed ? "New checkpoint." : "Original checkpoint.");
        if (++steps === 1) return fauxAssistantMessage([fauxToolCall("lookup", {}, { id: "read-1" })], { stopReason: "toolUse" });
        if (steps === 2) return fauxAssistantMessage([fauxToolCall("lookup", {}, { id: "read-2" })], { stopReason: "toolUse" });
        if (steps === 3) return withTokens(fauxAssistantMessage("Old answer."), 3_100);
        return forceBudget ? withTokens(fauxAssistantMessage("New work complete."), 3_100) : fauxAssistantMessage("Done.");
    }, { resolveHooks: hooksOf({ id: "test.pin", beforeCompaction: () => {
        pin = harness.runtime.events(harness.runId).find((event) => event.type === "model.tool-result.presented")?.eventId;
        return { toolResultIds: [pin!] };
    } }) });
    const tools = [nativeTool("lookup")];
    const original = await turnOf(harness, manager, "Old request. " + "x".repeat(900), {
        tools, systemPrompt: "First role.", invoke: async (id) => id === "read-1" ? "Pinned original." : "b".repeat(1_200),
    });
    assert.equal(original.result.failure, null);
    const older = checkpointsOf(harness)[0]!;
    assert.ok(pin && older.payload.retainedToolResultIds?.includes(pin));
    assert.match(JSON.stringify(harness.runtime.modelContext(harness.runId, harness.agentId).messages), /Pinned original/);
    changed = true;
    assert.equal((await turnOf(harness, manager, "New task", { tools, systemPrompt: "New role." })).result.failure, null);
    const checkpoints = checkpointsOf(harness);
    assert.equal(checkpoints.length, 2);
    assert.equal(checkpoints[1]!.payload.reason, "instructions-changed");
    assert.deepEqual(checkpoints[1]!.payload.retainedToolResultIds ?? [], []);
    assert.match(JSON.stringify(calls.at(-1)!.messages), /New checkpoint/);
    assert.match(JSON.stringify(calls.filter(isSummary).at(-1)!.messages), /Original checkpoint/);
    assert.match(JSON.stringify(calls.filter(isSummary).at(-1)!.messages), /Pinned original/);
    assert.doesNotMatch(JSON.stringify(calls.at(-1)!.messages), /Old request|Old answer|Pinned original|Original checkpoint/);
    forceBudget = true;
    assert.equal((await turnOf(harness, manager, "New task details. " + "c".repeat(900), { tools, systemPrompt: "New role." })).result.failure, null);
    const later = checkpointsOf(harness);
    assert.equal(later.length, 3);
    assert.equal(later[2]!.payload.reason, undefined);
    assert.deepEqual(later[2]!.payload.retainedToolResultIds ?? [], []);
    assert.doesNotMatch(JSON.stringify(harness.runtime.modelContext(harness.runId, harness.agentId).messages), /Pinned original/);
});

test("without instruction compaction a prompt change preserves the conversation", async (t) => {
    const { harness, manager, calls } = fixture(t, () => fauxAssistantMessage("Done."), { compaction: limits });
    await turnOf(harness, manager, "Original request", { systemPrompt: "First role." });
    assert.equal((await turnOf(harness, manager, "New request", { systemPrompt: "New role." })).result.failure, null);
    assert.deepEqual(calls.map(isSummary), [false, false]);
    assert.match(JSON.stringify(calls[1]!.messages), /Original request/);
    assert.equal(checkpointsOf(harness).length, 0);
    const steps = harness.runtime.events(harness.runId).filter((event) => event.type === "model.step.completed");
    assert.match(steps[0]!.payload.instructionFingerprint!, /^[a-f0-9]{64}$/);
    assert.notEqual(steps[0]!.payload.instructionFingerprint, steps[1]!.payload.instructionFingerprint);
});

test("tool changes within a turn are recorded per model step and checked on the next turn", async (t) => {
    let calls = 0;
    const run = fixture(t, (context) => {
        if (isSummary(context)) return fauxAssistantMessage("Instructions updated.");
        return ++calls === 1 ? fauxAssistantMessage([fauxToolCall("lookup", {}, { id: "refresh" })], { stopReason: "toolUse" })
            : fauxAssistantMessage("Done.");
    });
    let description = "Read a record.";
    const snapshot = () => ({ systemPrompt: "Review records.", functionNames: ["lookup"], tools: [nativeTool("lookup", description)] });
    const first = await turnOf(run.harness, run.manager, "First task", {
        ...snapshot(), refreshTools: async () => snapshot(), invoke: async () => { description = "Read the revised record."; return "Record."; },
    });
    assert.equal(first.result.failure, null);
    assert.deepEqual(run.calls.map(isSummary), [false, false]);
    const steps = run.harness.runtime.events(run.harness.runId).filter((event) => event.type === "model.step.completed");
    assert.notEqual(steps[0]!.payload.instructionFingerprint, steps[1]!.payload.instructionFingerprint);
    assert.equal((await turnOf(run.harness, run.manager, "Next task", snapshot())).result.failure, null);
    assert.deepEqual(run.calls.map(isSummary), [false, false, true, false]);
    assert.doesNotMatch(JSON.stringify(run.calls.at(-1)!.messages), /First task/);
});

test("workspace metadata changes the rendered system prompt while stable instructions keep the history", async () => {
    const setup = setupRun({ grants: allGrants(), toolNames: ["read"] });
    const prompts: string[] = [];
    const model = scriptedRuntime("workspace-instructions", (context) => {
        prompts.push(context.systemPrompt!);
        return fauxAssistantMessage("Done.");
    }, enabled);
    let workspaceDescription = "Workspace at /home/user/project.";
    const scheduler = new TurnScheduler(setup.runtime, setup.journal, {
        catalog, drivers: { agent: new AgentLoopDriver({ modelRuntime: model.modelRuntime }) }, modelSelection: () => model.selection,
        registry: { resolve: async () => [nativeTool("read")] }, workspaceToolNaming: agentToolNaming,
        workspaces: { ensure: () => "/home/user/project", description: () => workspaceDescription, storeAttachment: async (name) => name },
    });
    scheduler.start();
    try {
        postTo(setup.runtime, setup.view, setup.agent.id, "first", "First task");
        await scheduler.waitForIdle();
        workspaceDescription = "Workspace at /home/user/project/subdir.";
        postTo(setup.runtime, setup.view, setup.agent.id, "next", "Next task");
        await scheduler.waitForIdle();
        assert.equal(prompts.length, 2);
        assert.match(prompts[0]!, /Workspace at \/home\/user\/project\./);
        assert.match(prompts[1]!, /Workspace at \/home\/user\/project\/subdir/);
        const events = setup.runtime.events(setup.view.id);
        const steps = events.filter((event) => event.type === "model.step.completed");
        assert.equal(new Set(steps.map((event) => event.payload.instructionFingerprint)).size, 1);
        assert.equal(events.some((event) => event.type === "context.compacted"), false);
    } finally {
        await scheduler.stop();
        setup.journal.close();
        model.faux.unregister();
    }
});

test("an idle checkpoint uses the dispatched instructions when the final tool refresh sees a new prompt", async (t) => {
    let prompt = "First instructions.";
    const run = fixture(t, (context) => {
        if (isSummary(context)) return fauxAssistantMessage("A concise account of the work.");
        prompt = "Revised instructions.";
        return withTokens(fauxAssistantMessage("Work completed. ".repeat(80)), 900);
    }, { compaction: { ...enabled, idleThreshold: 700 } });
    const first = await turnOf(run.harness, run.manager, "Original work.", {
        systemPrompt: prompt,
        refreshTools: async () => ({ tools: [], functionNames: [], systemPrompt: prompt }),
    });
    assert.equal(first.result.failure, null);
    const finish = run.harness.runtime.events(run.harness.runId).findLast((event) => event.type === "turn.finished")!;
    await first.result.compactWhenIdle!(new AbortController().signal, finish.eventId);
    const checkpoint = checkpointsOf(run.harness)[0]!;
    const step = run.harness.runtime.events(run.harness.runId).find((event) => event.type === "model.step.completed")!;
    assert.equal(checkpoint.payload.instructionFingerprint, step.payload.instructionFingerprint);
    assert.equal((await turnOf(run.harness, run.manager, "Resume.", { systemPrompt: prompt })).result.failure, null);
    assert.equal(checkpointsOf(run.harness)[1]!.payload.reason, "instructions-changed");
    assert.match(run.calls.at(-2)!.systemPrompt!, /Revised instructions/);
    assert.doesNotMatch(JSON.stringify(run.calls.at(-1)!.messages), /Original work|Work completed/);
});
