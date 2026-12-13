import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Type } from "typebox";
import { contextToolResults } from "@ragents/agent";
import { fauxAssistantMessage, fauxToolCall, type AssistantMessage, type Context, type ModelCompaction } from "@ragents/ai";
import { AgentRuntimeManager, Journal, Orchestration, defineRunFunction, type AgentContribution, type ToolScope } from "@ragents/engine";
import { journalHarness, turnOf, hooksOf, scriptedRuntime, withTokens, isSummary } from "../../../packages/ragents/tests/agent-runtime-fixture.ts";
import { executionFor, testServices } from "../../../packages/ragents/tests/support.ts";
import { compactionContribution } from "../../../plugins/ragents.compaction/server/index.ts";
import { createContextTools } from "../../../plugins/ragents.compaction/server/tools.ts";

const compaction: ModelCompaction = { threshold: 20_000, maskThreshold: 6_000, keepRecentTokens: 2_000, summaryTokens: 1_000 };
const lookupText = (query: string) => `Lookup ${query}: ${"data ".repeat(700)}Detail ${query} at the end.`;
const fileText = `1\t${"x".repeat(3_400)}\n2\tKept file detail.`;
const viewText = `View: ${"button ".repeat(500)}`;
const tool = (name: string) => defineRunFunction({
  name, label: name, description: `Run ${name}.`, schema: Type.Object({ query: Type.Optional(Type.String()), file_path: Type.Optional(Type.String()) }),
  resultSchema: Type.String(), available: () => true, run: () => "",
});
const call = (name: string, input: Record<string, unknown> = {}) => (id: string) => withTokens(fauxAssistantMessage([fauxToolCall(name, input, { id })], { stopReason: "toolUse" }), 100);
const answer = (text: string) => () => withTokens(fauxAssistantMessage(text), 100);
const textOf = (message: Context["messages"][number]) => message.role === "toolResult"
  ? message.content.map((part) => part.type === "text" ? part.text : "").join("") : "";
const views: AgentContribution = {
  id: "test.views",
  afterToolCall: (_agent, outcome) => outcome.toolName === "view" ? { newestOnly: { kind: "ui-snapshot", outdatedText: "An older view." } } : undefined,
};

/** One agent on a scripted model; every model request takes the next step of the script and records what the model saw. */
const scenario = (id: string, modelCompaction: ModelCompaction, directory: string, options: { contextTools: boolean }) => {
  const script: ((id: string) => AssistantMessage)[] = [];
  const requests: { messages: Context["messages"]; maskings: number }[] = [];
  const summaries: Context[] = [];
  let maskingCalls = 0;
  let steps = 0;
  const setup = scriptedRuntime(id, (context) => {
    if (isSummary(context)) {
      summaries.push(structuredClone(context));
      return fauxAssistantMessage("Continue the lookups.");
    }
    requests.push({ messages: structuredClone(context.messages), maskings: maskingsOf().length });
    const next = script.shift();
    assert.ok(next, "The script has no step left.");
    return next(`call-${++steps}`);
  }, modelCompaction, { contextWindow: 40_000, maxTokens: 1_000 });
  const harness = journalHarness(setup.selection, directory, [{ capability: "plugin.state.write", scope: { kind: "run" }, delegable: false }]);
  const maskingsOf = () => harness.runtime.events(harness.runId).filter((event) => event.type === "context.masked");
  const plugin = compactionContribution(() => harness.runtime);
  const counted: AgentContribution = { ...plugin, beforeMasking: (agent, masking) => { maskingCalls++; return plugin.beforeMasking!(agent, masking); } };
  const manager = new AgentRuntimeManager({ modelRuntime: setup.modelRuntime, resolveHooks: hooksOf(counted, views) });
  const contextTools = createContextTools();
  const tools = [tool("read"), tool("ping"), tool("view"), tool("lookup"), ...(options.contextTools ? contextTools : [])];
  const scopeOf = (callId: string) => {
    const actor = harness.runtime.view(harness.runId).actors.find((entry) => entry.id === harness.agentId)!;
    const turnId = actor.lifecycle.kind === "running" ? actor.lifecycle.turnId : null;
    return {
      runtime: harness.runtime, caller: { runId: harness.runId, actorId: harness.agentId, turnId },
      context: () => ({ actorId: harness.agentId, commandId: `context-tool:${callId}`, turnId }),
    } as unknown as ToolScope;
  };
  const turn = (prompt: string, steps: readonly ((id: string) => AssistantMessage)[], onPing: () => void = () => {}) => {
    script.push(...steps);
    return turnOf(harness, manager, prompt, {
      tools,
      invoke: async (callId, name, input) => {
        const query = (input as { query?: string }).query;
        if (name === "read") return fileText;
        if (name === "view") return viewText;
        if (name === "lookup") return lookupText(query!);
        if (name === "ping") {
          onPing();
          return "ok";
        }
        return contextTools.find((entry) => entry.name === name)!.run(scopeOf(callId), callId, input as never) as never;
      },
    });
  };
  const close = async () => {
    await manager.shutdown();
    harness.journal.close();
    setup.faux.unregister();
  };
  return { harness, requests, summaries, maskingsOf, maskingCalls: () => maskingCalls, turn, close };
};

test("older tool results are masked in batches, recalled as originals, and stay stable across steps, restart, compaction and forks", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ragents-masking-"));
  const setup = scenario("masking", compaction, directory, { contextTools: true });
  const { harness, requests } = setup;
  try {
    const lookups = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => call("lookup", { query: String(index) }));
    const first = await setup.turn("Look everything up.", [
      call("read", { file_path: "src/app.ts" }), call("context_keep", { references: ["result-1"] }), call("ping"), call("view"), ...lookups,
      call("context_list", { query: "Detail 1 at the end" }), call("context_recall", { reference: "result-5", offset: 3_400 }),
      call("context_keep", { references: ["result-5"] }), answer("Lookups complete."),
    ]);
    assert.equal(first.result.failure, null);
    assert.equal(setup.maskingsOf().length, 2, "the long tool loop masks in two batches");
    assert.equal(harness.runtime.events(harness.runId).filter((event) => event.type === "context.compacted").length, 0);
    for (const [index, request] of requests.entries()) {
      const previous = requests[index - 1];
      if (!previous || previous.maskings !== request.maskings) continue;
      assert.deepEqual(request.messages.slice(0, previous.messages.length), previous.messages, `request ${index} keeps the bytes of request ${index - 1}`);
    }
    const stubs = setup.maskingsOf().flatMap((event) => event.payload.masks.map((mask) => mask.text));
    assert.ok(stubs.includes("Masked tool result result-5: lookup(query=\"1\") returned 3530 characters. context_recall restores it by this reference."), stubs.join("\n"));
    const results = contextToolResults(harness.runtime.modelContext(harness.runId, harness.agentId).entries);
    const masked = results.filter((result) => result.masked).map((result) => result.reference);
    assert.ok(!masked.includes("result-1"), "a kept result stays");
    assert.ok(!masked.includes("result-3"), "a result smaller than its stub stays");
    assert.ok(!masked.includes("result-4"), "a newest-only result stays");
    assert.ok(!masked.includes(results.at(-1)!.reference), "the recent part stays");
    assert.ok(masked.includes("result-5"));
    assert.match(textOf(results.find((result) => result.reference === "result-5")!.message), /Detail 1 at the end/);
    const last = requests.at(-1)!.messages;
    const listed = last.find((message) => message.role === "toolResult" && message.toolName === "context_list");
    assert.match(textOf(listed!), /result-5/);
    const recalled = last.find((message) => message.role === "toolResult" && message.toolName === "context_recall");
    assert.match(textOf(recalled!), /Detail 1 at the end/);
    const keep = last.findLast((message) => message.role === "toolResult" && message.toolName === "context_keep");
    assert.equal(keep?.role === "toolResult" && keep.isError, true);
    assert.match(textOf(keep!), /result-5 is masked in your context/);
    assert.ok(last.some((message) => message.role === "toolResult" && textOf(message).startsWith("Masked tool result result-5:")));

    const afterFirst = harness.runtime.modelContext(harness.runId, harness.agentId);
    const fork = harness.runtime.spawnAgent({ actorId: harness.runtime.view(harness.runId).ownerId, commandId: "fork-masked" }, harness.runId, {
      handle: "fork", displayName: "Fork", prompt: "Continue.", forkOf: harness.agentId,
      execution: executionFor("agent", { profile: "agent" }), grants: [], toolNames: null,
    }).actors.find((actor) => actor.handle === "fork")!;

    const firstMasking = setup.maskingsOf()[0]!.payload.masks[0]!.toolResultId;
    const lastResult = afterFirst.entries.findLast((entry) => entry.kind === "message" && entry.message.role === "toolResult")!.id;
    const viewId = afterFirst.entries.find((entry) => entry.kind === "message" && entry.message.role === "toolResult" && entry.message.toolName === "view")!.id;
    const second = await setup.turn(`Consider these notes. ${"note ".repeat(3_200)}`, [call("ping"), call("ping"), answer("Notes considered.")], () => {
      const turnId = harness.runtime.view(harness.runId).turns.at(-1)!.id;
      const mask = (masks: { toolResultId: string; text: string }[], commandId: string) => () => harness.runtime.maskContext(
        { actorId: harness.agentId, commandId, turnId }, harness.runId, harness.agentId, { turnId, masks, tokensBefore: 1, tokensAfter: 1 });
      assert.throws(mask([{ toolResultId: "missing", text: "Stub." }], "mask-missing"), /no tool result/);
      assert.throws(mask([{ toolResultId: firstMasking, text: "Stub." }], "mask-twice"), /already masked/);
      assert.throws(mask([{ toolResultId: viewId, text: "Stub." }], "mask-view"), /newest of its kind/);
      assert.throws(mask([{ toolResultId: lastResult, text: "Stub." }, { toolResultId: lastResult, text: "Stub." }], "mask-duplicate"), /twice/);
    });
    assert.equal(second.result.failure, null);
    assert.equal(setup.maskingsOf().length, 3, "the long input makes one masking worthwhile, the small results after it none");
    assert.ok(setup.maskingsOf()[2]!.payload.tokensAfter > compaction.maskThreshold!, "the later requests of the turn stay above the mask threshold");

    const third = await setup.turn(`Read this report. ${"line ".repeat(12_800)}`, [answer("Report read.")]);
    assert.equal(third.result.failure, null);
    assert.equal(harness.runtime.events(harness.runId).filter((event) => event.type === "context.compacted").length, 1);
    const summarized = JSON.stringify(setup.summaries.at(-1)!.messages);
    assert.match(summarized, /Masked tool result result-5/);
    assert.doesNotMatch(summarized, /Lookup 1: data/);
    assert.deepEqual(harness.runtime.modelContext(harness.runId, fork.id).messages, afterFirst.messages);

    const beforeRestart = harness.runtime.modelContext(harness.runId, harness.agentId);
    harness.journal.close();
    const restarted = testServices();
    const services = { ...restarted, newId: (kind: string) => `restored-${restarted.newId(kind)}` };
    const journal = new Journal(directory, services);
    try {
      const restored = new Orchestration(journal, services);
      assert.deepEqual(restored.modelContext(harness.runId, harness.agentId), beforeRestart);
      assert.deepEqual(restored.modelContext(harness.runId, fork.id).messages, afterFirst.messages);
      const runFork = restored.forkRun({ commandId: "fork-run-masked" }, harness.runId, restored.view(harness.runId).revision);
      const forked = restored.modelContext(runFork.id, harness.agentId);
      assert.deepEqual(forked.messages, beforeRestart.messages);
      assert.deepEqual(contextToolResults(forked.entries).map((result) => [result.reference, result.masked, result.message]),
        contextToolResults(beforeRestart.entries).map((result) => [result.reference, result.masked, result.message]));
    } finally {
      journal.close();
    }
  } finally {
    await setup.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("without a mask threshold, or for an agent without context_recall, every tool result stays in full", async () => {
  const { maskThreshold: _, ...unmasked } = compaction;
  for (const [name, modelCompaction, contextTools] of [["no-threshold", unmasked, true], ["no-recall", compaction, false]] as const) {
    const directory = mkdtempSync(join(tmpdir(), `ragents-masking-${name}-`));
    const setup = scenario(name, modelCompaction, directory, { contextTools });
    try {
      const { result } = await setup.turn("Look everything up.", [...[1, 2, 3, 4, 5, 6, 7, 8].map((index) => call("lookup", { query: String(index) })), answer("Done.")]);
      assert.equal(result.failure, null);
      assert.equal(setup.maskingsOf().length, 0, name);
      assert.equal(setup.maskingCalls() > 0, !contextTools, name);
      const seen = setup.requests.at(-1)!.messages.filter((message) => message.role === "toolResult").map(textOf);
      assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8].map((index) => lookupText(String(index))), name);
    } finally {
      await setup.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
});
