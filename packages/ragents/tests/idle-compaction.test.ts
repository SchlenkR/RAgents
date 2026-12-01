import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { estimateContextUsage } from "@ragents/agent";
import { fauxAssistantMessage, type Context } from "@ragents/ai";
import { modelContextOf } from "../src/agents/model-context.ts";
import { TurnScheduler } from "../src/agents/scheduler.ts";
import { AgentLoopDriver } from "../src/drivers/agent.ts";
import { fauxModelRuntime, isSummary } from "./agent-runtime-fixture.ts";
import { catalog, deferred, postTo, setupRun } from "./support.ts";

const history = "Original requirement. " + "Example detail. ".repeat(190);
const threshold = 3_000;
const idleThreshold = 600;

const idleRun = (t: TestContext, earlyLimit?: number) => {
    const { runtime, journal, view, agent } = setupRun({ toolNames: [] });
    const { faux, modelRuntime, selection } = fauxModelRuntime("idle-compaction", undefined, 0);
    const base = faux.getModel();
    modelRuntime.registerProvider(base.provider, {
        baseUrl: base.baseUrl, apiKey: "faux-key", api: faux.api,
        models: [{ ...base, contextWindow: 16_000, maxTokens: 1_000, compaction: {
            threshold, keepRecentTokens: 100, summaryTokens: 300, ...(earlyLimit === undefined ? {} : { idleThreshold: earlyLimit }),
        } }],
    });
    const diagnostics: string[] = [];
    const driver = new AgentLoopDriver({ modelRuntime, onDiagnostic: (entry) => diagnostics.push(entry.message) });
    const scheduler = new TurnScheduler(runtime, journal, { catalog, drivers: { agent: driver }, modelSelection: () => selection });
    scheduler.start();
    t.after(async () => {
        await scheduler.stop();
        journal.close();
        faux.unregister();
    });
    let posted = 0;
    return {
        faux, modelRuntime, scheduler, diagnostics,
        send: (content: string) => postTo(runtime, view, agent.id, `input-${++posted}`, content),
        events: () => runtime.events(view.id),
        turns: () => runtime.view(view.id).turns,
        subscribe: runtime.subscribe.bind(runtime),
        replay: () => modelContextOf(runtime.events(view.id), agent.id, (hash) => runtime.mediaContent(hash)),
    };
};

for (const [label, limit, input] of [
    ["below the idle threshold", idleThreshold, "Short question"],
    ["with no idle threshold", undefined, history],
] as const) {
    test(`a finished turn ${label} makes no summary request`, async (t) => {
        const run = idleRun(t, limit);
        run.faux.setResponses([fauxAssistantMessage("Answer.")]);
        run.send(input);
        await run.scheduler.waitForIdle();
        assert.deepEqual(run.turns().map((turn) => turn.status), ["completed"]);
        assert.equal(run.faux.state.callCount, 1);
        assert.equal(run.events().some((event) => event.type === "context.compacted"), false);
    });
}

test("an idle checkpoint follows the finished turn and reduces the replayed context usage", async (t) => {
    const run = idleRun(t, idleThreshold);
    const answer = "Detailed answer. ".repeat(40);
    run.faux.setResponses([
        fauxAssistantMessage(answer),
        (context) => {
            assert.ok(isSummary(context));
            assert.deepEqual(run.turns().map((turn) => turn.status), ["completed"]);
            assert.ok(estimateContextUsage(run.replay().entries).tokens > idleThreshold);
            return fauxAssistantMessage("Requirement and answer summarized.");
        },
    ]);
    run.send(history);
    await run.scheduler.waitForIdle();
    const events = run.events();
    const checkpoints = events.filter((event) => event.type === "context.compacted");
    assert.equal(checkpoints.length, 1);
    const checkpoint = checkpoints[0]!;
    assert.ok(events.some((event) => event.type === "turn.finished" && event.payload.turnId === checkpoint.payload.turnId
        && event.sequence < checkpoint.sequence));
    assert.equal(checkpoint.payload.model, "idle-compaction");
    const usage = estimateContextUsage(run.replay().entries);
    assert.ok(usage.tokens < idleThreshold);
    assert.equal(usage.lastUsageIndex, null);
    assert.match(JSON.stringify(run.replay().messages), /Requirement and answer summarized/);
    assert.doesNotMatch(JSON.stringify(run.replay().messages), /Original requirement|Detailed answer/);
    assert.equal(run.faux.state.callCount, 2);
    assert.deepEqual(run.diagnostics, []);
});

test("a final answer above the regular threshold leaves compaction to the idle phase", async (t) => {
    const run = idleRun(t, idleThreshold);
    run.faux.setResponses([
        fauxAssistantMessage("Detailed answer. ".repeat(40)),
        () => {
            assert.deepEqual(run.turns().map((turn) => turn.status), ["completed"]);
            assert.ok(estimateContextUsage(run.replay().entries).tokens > threshold);
            return fauxAssistantMessage("Requirements summarized.");
        },
        fauxAssistantMessage("Requirements and answer summarized."),
    ]);
    run.send(history.repeat(3));
    await run.scheduler.waitForIdle();
    assert.deepEqual(run.diagnostics, []);
    assert.equal(run.events().filter((event) => event.type === "context.compacted").length, 1);
});

test("input queued at turn completion starts before any idle summary", async (t) => {
    const run = idleRun(t, idleThreshold);
    const unsubscribe = run.subscribe((events) => {
        if (events.some((event) => event.type === "turn.finished")) {
            unsubscribe();
            run.send("Continue.");
        }
    });
    run.faux.setResponses([
        fauxAssistantMessage("First answer."),
        (context) => {
            assert.ok(!isSummary(context));
            assert.match(JSON.stringify(context.messages), /Continue\./);
            return fauxAssistantMessage("Second answer.");
        },
        fauxAssistantMessage("Requirements summarized."),
        fauxAssistantMessage("Second turn summarized."),
    ]);
    run.send(history);
    await run.scheduler.waitForIdle();
    const checkpoints = run.events().filter((event) => event.type === "context.compacted");
    assert.deepEqual(run.turns().map((turn) => turn.status), ["completed", "completed"]);
    assert.deepEqual(checkpoints.map((event) => event.payload.turnId), [run.turns()[1]!.id]);
    assert.deepEqual(run.diagnostics, []);
});

test("new input uses the original context immediately and a late cancelled summary cannot checkpoint", async (t) => {
    const run = idleRun(t, idleThreshold);
    const oldSummary = deferred();
    const nextAnswer = deferred();
    let idleSignal: AbortSignal | undefined;
    const stream = run.modelRuntime.streamSimple.bind(run.modelRuntime);
    run.modelRuntime.streamSimple = (model, context, options) => {
        if (isSummary(context) && !idleSignal) {
            const { signal, ...stubbornProvider } = options!;
            idleSignal = signal;
            return stream(model, context, stubbornProvider);
        }
        return stream(model, context, options);
    };
    let nextRequest: Context | undefined;
    run.faux.setResponses([
        fauxAssistantMessage("Initial answer."),
        async () => { await oldSummary.promise; return fauxAssistantMessage("Obsolete summary."); },
        async (context) => {
            nextRequest = context;
            await nextAnswer.promise;
            return fauxAssistantMessage("Second answer.");
        },
        (context) => {
            assert.ok(isSummary(context));
            assert.deepEqual(run.turns().map((turn) => turn.status), ["completed", "completed"]);
            return fauxAssistantMessage("Current summary.");
        },
        fauxAssistantMessage("Current summary."),
    ]);
    try {
        run.send(history);
        await t.waitFor(() => assert.ok(idleSignal));
        run.send("Follow up.");
        await t.waitFor(() => assert.ok(nextRequest));
        assert.equal(idleSignal!.aborted, true);
        assert.deepEqual(run.turns().map((turn) => turn.status), ["completed", "running"]);
        assert.match(JSON.stringify(nextRequest!.messages), /Original requirement/);
        assert.match(JSON.stringify(nextRequest!.messages), /Follow up/);
        oldSummary.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(run.events().some((event) => event.type === "context.compacted"), false);
        assert.equal(run.events().filter((event) => event.type === "model.input.presented").length, 2);
        assert.equal(run.faux.state.callCount, 3);
        nextAnswer.resolve();
        await run.scheduler.waitForIdle();
        const checkpoints = run.events().filter((event) => event.type === "context.compacted");
        assert.equal(checkpoints.length, 1);
        assert.match(checkpoints[0]!.payload.summary, /Current summary/);
        assert.doesNotMatch(checkpoints[0]!.payload.summary, /Obsolete summary/);
        assert.equal(checkpoints[0]!.payload.turnId, run.turns()[1]!.id);
        assert.deepEqual(run.diagnostics, []);
    } finally {
        oldSummary.resolve();
        nextAnswer.resolve();
    }
});

test("new input crossing the request threshold compacts in the new turn before model dispatch", async (t) => {
    const run = idleRun(t, idleThreshold);
    const idleSummary = deferred();
    const order: string[] = [];
    const input = "New requirement. " + "b".repeat(10_000);
    run.faux.setResponses([
        fauxAssistantMessage("First answer."),
        async () => {
            order.push("idle summary");
            await idleSummary.promise;
            return fauxAssistantMessage("Discarded summary.");
        },
        (context) => {
            assert.ok(isSummary(context));
            assert.deepEqual(run.turns().map((turn) => turn.status), ["completed", "running"]);
            order.push("request summary");
            return fauxAssistantMessage("First requirement summarized.");
        },
        (context) => {
            assert.ok(!isSummary(context));
            assert.match(JSON.stringify(context.messages), /First requirement summarized/);
            assert.doesNotMatch(JSON.stringify(context.messages), /Original requirement/);
            assert.match(JSON.stringify(context.messages), /New requirement/);
            order.push("answer");
            return fauxAssistantMessage("Second answer.");
        },
        fauxAssistantMessage("Current requirements summarized."),
    ]);
    try {
        run.send(history);
        await t.waitFor(() => assert.deepEqual(order, ["idle summary"]));
        run.send(input);
        await t.waitFor(() => assert.deepEqual(order, ["idle summary", "request summary", "answer"]));
        idleSummary.resolve();
        await run.scheduler.waitForIdle();
        const events = run.events();
        const second = run.turns()[1]!;
        assert.equal(second.status, "completed");
        const checkpoint = events.find((event) => event.type === "context.compacted");
        const step = events.find((event) => event.type === "model.step.completed" && event.payload.turnId === second.id);
        assert.ok(checkpoint?.type === "context.compacted" && step && checkpoint.sequence < step.sequence);
        assert.equal(checkpoint.payload.turnId, second.id);
        assert.deepEqual(run.diagnostics, []);
    } finally {
        idleSummary.resolve();
    }
});
