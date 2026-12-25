import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, type TestContext } from "node:test";
import { Value } from "typebox/value";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@ragents/ai";
import { AgentLoopDriver, createAccessContext, FixedWorkspaces, Journal, Orchestration, ToolRegistry, TurnScheduler, type ToolScope } from "@ragents/engine";
import { fauxModelRuntime, journalHarness } from "../../../packages/ragents/tests/agent-runtime-fixture.ts";
import { catalog, manualExecution, testServices } from "../../../packages/ragents/tests/support.ts";
import { STEERING_MAX_CHARS } from "../../../packages/ragents/src/agents/scheduler.ts";
import { suggestionsContracts } from "../../../plugins/ragents.suggestions/contract.ts";
import { plugin } from "../../../plugins/ragents.suggestions/server/index.ts";
import { createSuggestTool } from "../../../plugins/ragents.suggestions/server/suggest-tool.ts";
import { coreChannels } from "../src/api/core-methods.ts";
import { assertRunRights } from "../src/api/rights.ts";
import { coreSources, dispatchMethod, methodContext, openRunAccess } from "./rpc-fixture.ts";

const directory = await mkdtemp(path.join(tmpdir(), "ragents-suggestions-"));
Object.assign(process.env, { DATA_DIR: directory, PRODUCT_PROFILE: "test", PRODUCT_ID: "test", PRODUCT_TITLE: "Test" });
const { composeProfile } = await import("../src/profile/compose.ts");
after(() => rm(directory, { recursive: true, force: true }));

const pluginId = "ragents.suggestions";
const toolName = "suggest_replies";
const reader = createAccessContext({ enabled: true, user: { id: "reader", label: "Reader", rights: ["runs.read"] } });

const accessPolicy = { ...openRunAccess, ownerOf: (id: string) => id === "private" ? "owner" : undefined };
const profile = (runtime: Orchestration, maxCount?: string, ids = [pluginId]) => {
  const previous = process.env.RAGENTS__SUGGESTIONS__SUGGESTIONS_MAX_COUNT;
  if (maxCount === undefined) delete process.env.RAGENTS__SUGGESTIONS__SUGGESTIONS_MAX_COUNT;
  else process.env.RAGENTS__SUGGESTIONS__SUGGESTIONS_MAX_COUNT = maxCount;
  try {
    return composeProfile({ product: { id: "test", title: "Test" }, pluginIds: ids, modules: new Map([[pluginId, plugin]]), web: new Map(), executor: [] }, {
      runtime: () => runtime, ensureSession: () => {}, ensureWorkspaceAccess: () => {},
      ensureRunReadable: (access, runId) => assertRunRights(access, runId, "read", accessPolicy),
      sessionWorkspaceFor: () => { throw new Error("The plugin needs no workspace"); },
    });
  } finally {
    if (previous === undefined) delete process.env.RAGENTS__SUGGESTIONS__SUGGESTIONS_MAX_COUNT;
    else process.env.RAGENTS__SUGGESTIONS__SUGGESTIONS_MAX_COUNT = previous;
  }
};

test("the profile sets the maximum in the native tool schema and can omit the plugin", async (t) => {
  const { runtime, journal, runId, agentId } = journalHarness({ provider: "test", model: "test" });
  t.after(() => journal.close());
  runtime.selectPrimaryActor({ actorId: runtime.view(runId).ownerId, commandId: "primary" }, runId, agentId);
  const view = runtime.view(runId);
  const actor = view.actors.find((entry) => entry.id === agentId)!;
  for (const [setting, limit] of [[undefined, 4], ["1", 1], ["2", 2], ["4", 4]] as const) {
    const host = profile(runtime, setting);
    const contributor = host.tools.entries().find((entry) => entry.descriptors.some((tool) => tool.name === toolName))!;
    const [tool] = await contributor.tools({ runId, actorId: agentId, turnId: null, actor, view, workspace: directory });
    const suggestions = Array.from({ length: limit }, (_, index) => `Explain option ${index + 1}.`);
    assert.equal(Value.Check(tool!.schema, { suggestions }), true);
    assert.equal(Value.Check(tool!.schema, { suggestions: [...suggestions, "Show examples."] }), false);
  }
  for (const setting of ["0", "5", "1.5", "many", ""]) {
    assert.throws(() => profile(runtime, setting), /SUGGESTIONS_MAX_COUNT/);
  }
  const enabled = profile(runtime);
  assert.deepEqual(await dispatchMethod(enabled.methods, suggestionsContracts.current.id, { runId: "unstarted" }, reader), { suggestions: [] });
  assert.deepEqual(enabled.publicProfile(reader).plugins.find((entry) => entry.id === pluginId)?.config?.hiddenToolNames, [toolName]);
  assert.match(await enabled.prompts.render({ functions: [toolName] }), /suggest_replies/);
  assert.doesNotMatch(await enabled.prompts.render({ functions: [] }), /suggest_replies/);
  await assert.rejects(dispatchMethod(enabled.methods, suggestionsContracts.current.id, { runId: "private" }, reader), /Run private does not exist/);
  const disabled = profile(runtime, "invalid", []);
  assert.equal(disabled.methods.find(suggestionsContracts.current.id), undefined);
  assert.equal(disabled.tools.describe().some((tool) => tool.name === toolName), false);
  assert.doesNotMatch(await disabled.prompts.render({ functions: "all" }), /suggest_replies/);
});

test("each suggested message fits on one line, contains a letter or digit and has at most 120 code points", () => {
  const tool = createSuggestTool(4);
  const run = (suggestions: string[]) => tool.run({} as ToolScope, "call", { suggestions } as never);
  for (const input of [{}, { suggestions: [] }, { suggestions: [""] }, { suggestions: ["x".repeat(121)] }, { suggestions: [42] }]) {
    assert.equal(Value.Check(tool.schema, input), false);
  }
  const limit = "x".repeat(118) + "\u{1f642}.";
  assert.equal(Value.Check(tool.schema, { suggestions: [limit] }), true);
  assert.equal(Value.Check(tool.schema, { suggestions: [limit + "x"] }), false);
  for (const text of ["   ", "..."]) {
    assert.throws(() => run(["Compare the options.", text]), /suggestions\.1 must contain a letter or digit/);
  }
  for (const lineBreak of ["\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"]) {
    assert.throws(() => run(["Describe both" + lineBreak + "options."]), /suggestions\.0 must fit on one line/);
  }
  assert.doesNotThrow(() => run(["Compare the choices. Show the costs.", "3.5", "\u8aaa\u660e\u3002\u7e7c\u7e8c\u3002"]));
});

const answer = (suggestions: string[]) => fauxAssistantMessage([
  fauxText("Here are the options."), fauxToolCall(toolName, { suggestions }),
], { stopReason: "toolUse" });

const scripted = async (t: TestContext) => {
  const { faux, modelRuntime, selection } = fauxModelRuntime("suggestions-model");
  const journalDirectory = await mkdtemp(path.join(directory, "journal-"));
  const { runId, agentId, runtime, journal } = journalHarness(selection, journalDirectory);
  const ownerId = runtime.view(runId).ownerId;
  runtime.selectPrimaryActor({ actorId: ownerId, commandId: "primary" }, runId, agentId);
  const host = profile(runtime);
  const registry = new ToolRegistry();
  for (const contributor of host.tools.entries()) registry.register(contributor);
  const driver = new AgentLoopDriver({ modelRuntime });
  const scheduler = new TurnScheduler(runtime, journal, {
    drivers: { agent: driver }, catalog, registry, workspaces: new FixedWorkspaces(directory), modelSelection: () => selection,
    basePrompt: (_runId, _actor, functions) => host.prompts.render({ functions }),
  });
  t.after(async () => { await scheduler.stop(); await driver.shutdown(); faux.unregister(); journal.close(); });

  const current = (methods = host.methods) => dispatchMethod(methods, suggestionsContracts.current.id, { runId }, reader);
  const send = (commandId: string, content: string, origin?: "human") => runtime.enqueueInput(
    { actorId: ownerId, commandId }, runId, { actorId: agentId, content, origin });
  return { faux, runtime, runId, journal, journalDirectory, scheduler, current, send };
};

test("the client sees replies only at turn finish, can read them after reload, and clears them on a turn or message", async (t) => {
  const { faux, runtime, runId, journal, journalDirectory, scheduler, current, send } = await scripted(t);
  const sources = coreSources({
    subscribeRun: (id, changed) => journal.subscribe((events) => { if (events.some((event) => event.runId === id)) changed(); }),
  }, { runOwner: () => "reader" });
  const channel = coreChannels(sources).find((entry) => entry.contract.id === "ragents.run")!;
  const reads = new Map<string, Promise<unknown>>();
  const unsubscribe = await channel.open({ runId }, (message) => {
    const last = runtime.recentEvents(runId).next().value!;
    reads.set(message.kind === "ready" ? "ready" : last.type, current());
  }, methodContext(reader));
  t.after(unsubscribe);

  const first = ["Vergleiche das mit ca. 3.5 bar Druck.", "Wie hoch war der Verbrauch im Jan. 2026?"];
  const next = ["Show me an example."];
  const latest = ["Summarize the example.", "Show me a variation."];
  faux.setResponses([answer(first), fauxAssistantMessage("That completes the review."), answer(next), answer(latest)]);
  assert.deepEqual(await reads.get("ready"), { suggestions: [] });
  send("start", "List my options.", "human");
  scheduler.start();
  await scheduler.waitForIdle();
  assert.equal(faux.state.callCount, 1);
  assert.deepEqual(runtime.view(runId).turns[0]?.outputs.map((output) => output.text), ["Here are the options."]);
  assert.deepEqual(await reads.get("tool.call.completed"), { suggestions: [] });
  assert.deepEqual(await reads.get("turn.finished"), { suggestions: first });

  send("notice", "The review is complete.");
  await scheduler.waitForIdle();
  assert.deepEqual(await reads.get("turn.started"), { suggestions: [] });
  assert.deepEqual(await current(), { suggestions: [] });
  send("another", "Describe the remaining options.", "human");
  await scheduler.waitForIdle();
  assert.deepEqual(await current(), { suggestions: next });
  send("take-reply", next[0]!, "human");
  assert.deepEqual(await reads.get("actor.input.enqueued"), { suggestions: [] });
  await scheduler.waitForIdle();
  assert.deepEqual(await current(), { suggestions: latest });
  assert.equal(faux.state.callCount, 4);
  await scheduler.stop();
  journal.close();
  const services = testServices();
  const replay = new Journal(journalDirectory, services);
  try {
    const restored = new Orchestration(replay, services);
    assert.deepEqual(await current(profile(restored).methods), { suggestions: latest });
    assert.deepEqual(await current(profile(restored, "1").methods), { suggestions: latest.slice(0, 1) });
  } finally { replay.close(); }
});

test("a human message steering the answer supersedes its suggested replies", async (t) => {
  const { faux, scheduler, runtime, runId, current, send } = await scripted(t);
  const stop = runtime.subscribe((events) => {
    if (events.some((event) => event.type === "tool.call.completed" && event.payload.name === toolName)) {
      send("steer", "I already chose the first option.", "human");
    }
  });
  t.after(stop);
  faux.setResponses([answer(["Compare the options."]), fauxAssistantMessage("The first option is ready.")]);
  send("start", "Explain the options.", "human");
  scheduler.start();
  await scheduler.waitForIdle();
  assert.equal(faux.state.callCount, 2);
  assert.deepEqual(runtime.view(runId).turns.map((turn) => turn.status), ["completed"]);
  assert.deepEqual(await current(), { suggestions: [] });
});

test("the model receives a field error for invalid replies and can correct the call", async (t) => {
  const { faux, scheduler, runtime, runId, current, send } = await scripted(t);
  const expected = ["Show me an example."];
  faux.setResponses([answer(["x".repeat(121)]), answer(["Compare\nthe options."]), answer(expected)]);
  send("start", "Describe the options.", "human");
  scheduler.start();
  await scheduler.waitForIdle();
  const errors = runtime.events(runId).flatMap((event) => event.type === "tool.call.failed" ? [event.payload.error] : []);
  assert.equal(errors.length, 2);
  assert.match(errors[0]!, /suggestions/);
  assert.match(errors[0]!, /120/);
  assert.match(errors[1]!, /one line/);
  assert.deepEqual(await current(), { suggestions: expected });
  assert.equal(faux.state.callCount, 3);
});

test("starting a background turn clears the primary actor's replies", async (t) => {
  const { faux, runtime, runId, scheduler, current, send } = await scripted(t);
  faux.setResponses([answer(["Compare the options."])]);
  send("start", "Describe the options.", "human");
  scheduler.start();
  await scheduler.waitForIdle();
  assert.deepEqual(await current(), { suggestions: ["Compare the options."] });

  const ownerId = runtime.view(runId).ownerId;
  const worker = runtime.spawnAgent({ actorId: ownerId, commandId: "worker" }, runId, {
    handle: "worker", displayName: "Worker", prompt: "Review the options.", execution: manualExecution(), grants: [], toolNames: null,
  }).actors.find((actor) => actor.handle === "worker")!;
  const input = runtime.enqueueInput({ actorId: ownerId, commandId: "notify" }, runId, { actorId: worker.id, content: "Review the options." }).inputs.at(-1)!;
  runtime.startTurn({ actorId: worker.id, commandId: "review" }, runId, worker.id, input.id);
  assert.deepEqual(await current(), { suggestions: [] });
});

test("a reply for an earlier message stays hidden when a newer human input is waiting for its own turn", async (t) => {
  const { faux, runtime, scheduler, current, send } = await scripted(t);
  const atFinish: Promise<unknown>[] = [];
  t.after(runtime.subscribe((events) => {
    if (events.some((event) => event.type === "turn.finished")) atFinish.push(current());
  }));
  faux.setResponses([
    () => {
      send("pending", "x".repeat(STEERING_MAX_CHARS + 1), "human");
      return answer(["Compare the options."]);
    },
    fauxAssistantMessage("That answers the follow-up."),
  ]);
  send("start", "Describe the options.", "human");
  scheduler.start();
  await scheduler.waitForIdle();
  assert.deepEqual(await Promise.all(atFinish), [{ suggestions: [] }, { suggestions: [] }]);
});
