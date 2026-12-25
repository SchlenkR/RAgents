import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import test from "node:test";
import { createAccessContext, DomainError, eventSubjectOf, Journal, LiveBus, Orchestration, PluginHost } from "@ragents/engine";
import { project, viewOf } from "../../../packages/ragents/src/domain/projection.ts";
import { executionFor, manualExecution, allGrants, testServices, textStep, thinkingStep } from "../../../packages/ragents/tests/support.ts";
import type { ChatSessionLike } from "../src/chat-handler.ts";
import { attachmentContentPath, coreContracts } from "../src/api/contracts.ts";
import { coreChannels, coreMethods } from "../src/api/core-methods.ts";
import { coreSources, methodContext } from "./rpc-fixture.ts";
import { chatDisplayEnvDescriptors, chatDisplayPolicyFromEnvironment } from "../src/plugin-support/chat-display-policy.ts";
import { declaredEnvironment } from "../src/plugin-support/plugin-config.ts";
import { actorChatHistoryOf, type ActorConversations } from "../src/ragents/actor-chat-history.ts";
import { chatHistoryOf } from "../src/ragents/chat-projection.ts";
import { applyEvent, type ChatEvent, type Message } from "@schlenkr/quassel/events";
import type { Engine } from "../src/ragents/engine.ts";
import { RunChatSession } from "../src/ragents/session.ts";
import { unavailableActorPrograms } from "./actor-programs-fixture.ts";
import { accessibleActorConversations, accessibleRunView } from "../src/access-projection.ts";
import { chatProduct } from "./fixtures/chat-product.ts";

function fixture() {
  const services = testServices();
  const journal = new Journal(":memory:", services);
  const runtime = new Orchestration(journal, services);
  const initial = runtime.createRun({ commandId: "create" }, { runId: "actor-history", title: "History", ownerHandle: "human", ownerDisplayName: "Human" });
  const { id, ownerId } = initial;
  const context = (actorId = ownerId, turnId?: string) => ({ actorId, commandId: services.newId("command"), ...(turnId ? { turnId } : {}) });
  const spawn = (handle: string) => runtime.spawnAgent(context(), id, {
    handle, displayName: handle, prompt: "", execution: manualExecution(), grants: allGrants(), toolNames: [],
  }).actors.find((actor) => actor.handle === handle)!;
  const coordinator = spawn("coordinator");
  const reviewer = spawn("reviewer");
  const script = runtime.createScriptActor(context(), id, { handle: "notelist", displayName: "Note list", grants: [], toolNames: [] }).actors.find((actor) => actor.kind === "script")!;
  runtime.selectPrimaryActor(context(), id, coordinator.id);
  const input = (actorId: string, text: string, from = ownerId, turnId?: string, artifactIds: string[] = []) => runtime.enqueueInput(context(from, turnId), id,
    { actorId, content: text, artifactIds, ...from === ownerId ? { origin: "human" as const } : {} }).inputs.at(-1)!;
  const start = (actorId: string, text: string) => {
    const queued = input(actorId, text);
    return runtime.startTurn(context(actorId), id, actorId, queued.id).turns.at(-1)!.id;
  };
  const tool = (actorId: string, turnId: string, text: string) => runtime.startToolCall(context(actorId, turnId), id, actorId, { turnId, toolCallId: "same-id", name: "read", input: { path: text } });
  const complete = (actorId: string, turnId: string, text: string) => runtime.completeToolCall(context(actorId, turnId), id, actorId, { turnId, toolCallId: "same-id", name: "read", output: { text } });
  const finish = (actorId: string, turnId: string) => runtime.finishTurn(context(actorId, turnId), id, actorId, { turnId, outcome: "completed" });
  const history = () => actorChatHistoryOf(runtime.view(id), runtime.events(id));
  const primaryHistory = (primaryActorId: string) => {
    const view = runtime.view(id);
    const events = runtime.events(id);
    return chatHistoryOf(events, {
      conversationId: events[0].eventId,
      primaryActorId,
      ownerId,
      labelOf: (actorId) => view.actors.find((actor) => actor.id === actorId)?.displayName,
      turnOf: (turnId) => view.turns.find((turn) => turn.id === turnId)!,
      inputOf: (inputId) => view.inputs.find((input) => input.id === inputId)!,
      sourceOf: (eventId) => {
        const source = events.find((event) => event.eventId === eventId)!;
        return { type: source.type, subjectId: eventSubjectOf(runtime.state(id), source) };
      },
      handleOf: (actorId) => view.actors.find((actor) => actor.id === actorId)!.handle,
      interruptedByCommand: (commandId, actorId) => events.some((event) => event.commandId === commandId
        && event.type === "turn.interrupted" && view.turns.find((turn) => turn.id === event.payload.turnId)?.actorId === actorId),
    }).reduce(applyEvent, [] as Message[]);
  };
  const session = (runId = id, live = new LiveBus()) => new RunChatSession({
    engine: { journal, runtime, live, scheduler: { isRunning: () => false } } as unknown as Engine,
    id: runId, product: chatProduct("coordinator", { runTitle: "History", ownerHandle: "human", ownerDisplayName: "Human" }),
    assertUsable: () => {}, prepare: async () => {}, prepareWorkspace: async () => {}, started: async () => {}, scriptEntryFor: () => undefined, startEntryFor: () => undefined, actorPrograms: unavailableActorPrograms,
  });
  return { journal, runtime, id, ownerId, context, coordinator, reviewer, script, input, start, tool, complete, finish, history, primaryHistory, session };
}

test("run and actor history classify system lines by recorded cause, including older unmarked output", (t) => {
  const f = fixture();
  t.after(() => f.journal.close());
  const actor = f.coordinator.id;
  const turnId = f.start(actor, "Work");
  const output = { turnId, text: "Error: example" };
  f.runtime.appendRuntimeOutput(f.context(actor, turnId), f.id, actor, output);
  f.runtime.appendRuntimeOutput(f.context(actor, turnId), f.id, actor, { ...output, isError: true });
  f.runtime.interruptTurn(f.context(actor, turnId), f.id, actor, { turnId, reason: "Timeout", cause: "error" });
  f.runtime.stopActor(f.context(), f.id, actor, "External session lost", "error");
  for (const messages of [f.primaryHistory(actor), f.history().actors[actor]])
    assert.deepEqual(messages.filter((message) => message.role === "system").map((message) => message.tone), [undefined, "error", "error", "error"]);
});

const chatHost = (thinkingVisible?: string) => {
  const plugins = new PluginHost({
    product: { id: "test", title: "Test" }, dataDirectory: tmpdir(), storageModes: { sessionsRoot: 0o700, session: 0o700 },
  });
  const chatSteps = chatDisplayPolicyFromEnvironment({
    ...declaredEnvironment("test.product", chatDisplayEnvDescriptors),
    optional: (key) => key === "CHAT_THINKING_VISIBLE" ? thinkingVisible : undefined,
  }, { selectable: true });
  return plugins.register({ manifest: { id: "test.product" }, register: (host) => host.clientConfig({ chatSteps }) });
};

for (const setting of [undefined, "1", "0"]) {
  test(`CHAT_THINKING_VISIBLE=${setting ?? "default"} applies to history, replay and live events even for administrators`, async (t) => {
    const f = fixture();
    const live = new LiveBus();
    const session = f.session(f.id, live);
    t.after(() => { session.dispose(); f.journal.close(); });
    const sources = coreSources({ get: async () => session }, { plugins: chatHost(setting) });
    const channel = coreChannels(sources).find((entry) => entry.contract.id === coreContracts.channels.chat.id)!;
    const history = coreMethods(sources).find((entry) => entry.contract.id === coreContracts.chat.actorHistory.id)!;
    const actor = f.coordinator.id;

    for (const id of [actor, f.reviewer.id]) {
      const turnId = f.start(id, "Read notes");
      f.runtime.completeModelStep(f.context(id, turnId), f.id, id, { turnId, step: thinkingStep("Saved reasoning") });
      f.tool(id, turnId, "notes.txt");
      f.complete(id, turnId, "Notes");
      f.runtime.completeModelStep(f.context(id, turnId), f.id, id, { turnId, step: textStep("Done") });
      f.finish(id, turnId);
    }
    session.attach();

    const streams: ChatEvent[][] = [];
    const thinking = setting === "0" ? [] : ["thinking"];
    const replay = ["reset", "user", ...thinking, "tool", "tool-result", "text", "turn-done", "status", "replay-end"];
    for (const rights of [["*"], ["runs.read", "runs.inspect"], ["runs.read", "runs.trace"], ["runs.read"]]) {
      const access = createAccessContext({ enabled: true, user: { id: "reader", label: "Reader", rights } });
      const details = access.can("runs.inspect") || access.can("runs.trace");
      const context = methodContext(access);
      const saved = await history.execute({ runId: f.id }, context) as ActorConversations;
      for (const id of [actor, f.reviewer.id]) {
        assert.deepEqual(saved.actors[id].map((message) => message.role), ["user", ...thinking, "tool", "assistant"]);
        assert.equal(saved.actors[id].find((message) => message.tool)?.tool?.name, details ? "read" : "");
        if (setting !== "0") assert.equal(saved.actors[id].find((message) => message.role === "thinking")?.text, details ? "Saved reasoning" : "");
      }
      const events: ChatEvent[] = [];
      t.after(await channel.open({ runId: f.id }, (event) => events.push(event as ChatEvent), context));
      assert.deepEqual(events.map((event) => event.kind), replay);
      streams.push(events);
    }

    const turnId = f.start(actor, "Continue");
    live.publish(f.id, actor, { kind: "turn-started", turnId });
    live.publish(f.id, actor, { kind: "thinking", delta: "Live reasoning" });
    live.publish(f.id, actor, { kind: "tool", id: "read", name: "read", arguments: "{}" });
    for (const events of streams) {
      assert.deepEqual(events.slice(replay.length).map((event) => event.kind), ["user", "status", ...thinking, "tool"]);
    }
    assert.ok(f.runtime.events(f.id).some((event) => event.type === "model.reasoning.completed"));
    assert.match(JSON.stringify(f.runtime.modelContext(f.id, actor).messages), /Saved reasoning/);
  });
}

test("actor histories survive a primary switch mid-tool, parallel actors, reused call ids and fresh replay", () => {
  const f = fixture();
  try {
    const a = f.coordinator.id, b = f.reviewer.id;
    const first = f.start(a, "First task");
    f.runtime.completeModelStep(f.context(a, first), f.id, a, { turnId: first, step: thinkingStep("I am checking the notes.") });
    assert.equal(f.history().actors[a].at(-1)?.closed, true);
    f.tool(a, first, "first.txt");
    const other = f.start(b, "Other task");
    f.tool(b, other, "other.txt");
    const before = f.history();
    f.runtime.selectPrimaryActor(f.context(), f.id, f.script.id);
    assert.deepEqual(f.history().actors[a], before.actors[a]);
    f.complete(a, first, "First result");
    f.runtime.failToolCall(f.context(b, other), f.id, b, { turnId: other, toolCallId: "same-id", name: "read", error: "Foreign error" });
    f.runtime.completeModelStep(f.context(a, first), f.id, a, { turnId: first, step: textStep("Answer one") });
    f.finish(a, first);
    const second = f.start(a, "Second task");
    f.tool(a, second, "second.txt");
    f.complete(a, second, "Second result");
    f.finish(a, second);
    const result = f.history();
    assert.deepEqual(result.actors[a].map((message) => message.role), ["user", "thinking", "tool", "assistant", "user", "tool"]);
    const calls = result.actors[a].filter((message) => message.tool);
    assert.deepEqual(calls.map((message) => JSON.parse(message.tool!.result!).text), ["First result", "Second result"]);
    assert.deepEqual(calls.map((message) => JSON.parse(message.tool!.arguments).path), ["first.txt", "second.txt"]);
    assert.notEqual(calls[0].tool!.id, calls[1].tool!.id);
    assert.equal(result.actors[b].find((message) => message.tool)?.tool?.result, "Foreign error");
    assert.equal(result.actors[b].find((message) => message.tool)?.tool?.isError, true);
    assert.deepEqual(result.actors[f.script.id], []);
    assert.equal(result.actors[f.ownerId], undefined);
    assert.ok(result.actors[a].every((message) => message.sender === (message.role === "user" ? f.ownerId : a)));
    const replay = project(f.runtime.events(f.id));
    assert.ok(replay);
    assert.deepEqual(actorChatHistoryOf(viewOf(replay), f.runtime.events(f.id)), result);
    assert.deepEqual(f.session().actorConversations(), result);
    assert.equal(result.revision, f.runtime.view(f.id).revision);
  } finally { f.journal.close(); }
});

test("primary and actor journals share text and tool payloads while keeping actor tool identities and interrupted results", () => {
  const f = fixture();
  try {
    const actor = f.coordinator.id;
    const first = f.start(actor, "First task");
    f.runtime.completeModelStep(f.context(actor, first), f.id, actor, { turnId: first, step: thinkingStep("First thought.") });
    f.runtime.completeModelStep(f.context(actor, first), f.id, actor, { turnId: first, step: thinkingStep("Second thought.") });
    f.runtime.startToolCall(f.context(actor, first), f.id, actor, { turnId: first, toolCallId: "same-id", name: "read", input: null });
    f.complete(actor, first, "Result");
    f.runtime.completeModelStep(f.context(actor, first), f.id, actor, { turnId: first, step: textStep("The answer.") });
    f.finish(actor, first);
    const second = f.start(actor, "Second task");
    f.tool(actor, second, "second.txt");
    f.runtime.stopActor(f.context(), f.id, actor, "Interrupted");
    const primary = f.primaryHistory(actor);
    const actorMessages = f.history().actors[actor];
    const primaryTools = primary.flatMap((message) => message.tool ? [message.tool] : []);
    const actorTools = actorMessages.flatMap((message) => message.tool ? [message.tool] : []);
    assert.deepEqual(primaryTools.map((tool) => tool.id), ["same-id", "same-id"]);
    assert.deepEqual(actorTools.map((tool) => tool.id), [JSON.stringify([first, "same-id"]), JSON.stringify([second, "same-id"])]);
    assert.equal(primaryTools[0].arguments, "null");
    assert.equal(actorTools[0].arguments, primaryTools[0].arguments);
    assert.equal(actorTools[0].result, primaryTools[0].result);
    assert.equal(primaryTools[1].result, "Interrupted");
    assert.equal(primaryTools[1].isError, true);
    assert.equal(actorTools[1].result, "Interrupted");
    assert.equal(actorTools[1].isError, true);
    assert.equal(primary.filter((message) => message.role === "thinking").length, 1);
    assert.equal(actorMessages.filter((message) => message.role === "thinking").length, 2);
    const primaryText = primary.find((message) => message.role === "assistant")!;
    const actorText = actorMessages.find((message) => message.role === "assistant")!;
    assert.equal(primaryText.text, actorText.text);
    assert.deepEqual(primaryText.textCursor, actorText.textCursor);
    assert.deepEqual(primary.filter((message) => message.role === "system").map((message) => message.text), ["Interrupted"]);
    assert.deepEqual(actorMessages.filter((message) => message.role === "system").map((message) => message.text), ["Interrupted"]);
    assert.ok(primary.at(-1)?.closed && actorMessages.at(-1)?.closed);
  } finally { f.journal.close(); }
});

test("a failed turn closes its open tool calls with its reason in the primary and the actor chat", () => {
  const f = fixture();
  try {
    const actor = f.coordinator.id;
    const turn = f.start(actor, "Task");
    f.tool(actor, turn, "open.txt");
    f.runtime.finishTurn(f.context(actor, turn), f.id, actor, { turnId: turn, outcome: "failed", reason: "The model failed." });
    const primaryTools = f.primaryHistory(actor).flatMap((message) => message.tool ? [message.tool] : []);
    const actorTools = f.history().actors[actor].flatMap((message) => message.tool ? [message.tool] : []);
    assert.deepEqual([primaryTools, actorTools].map((tools) => tools.map((tool) => [tool.result, tool.isError])), [
      [["The model failed.", true]],
      [["The model failed.", true]],
    ]);
  } finally { f.journal.close(); }
});

test("stopping an actor mid-turn names the reason once in the primary and the actor chat, separate commands both", () => {
  const f = fixture();
  try {
    const actor = f.coordinator.id;
    const reasonCount = (messages: readonly Message[], reason: string) => messages.filter((message) => message.role === "system" && message.text === reason).length;
    const interrupted = f.start(actor, "First task");
    f.runtime.interruptTurn(f.context(), f.id, actor, { turnId: interrupted, reason: "Turn interrupted" });
    const turn = f.start(actor, "Task");
    f.tool(actor, turn, "open.txt");
    f.runtime.stopActor(f.context(), f.id, actor, "Work stopped by the operator");
    for (const messages of [f.primaryHistory(actor), f.history().actors[actor]]) {
      assert.equal(reasonCount(messages, "Work stopped by the operator"), 1);
      assert.equal(reasonCount(messages, "Turn interrupted"), 1);
      assert.equal(messages.find((message) => message.tool)?.tool?.result, "Work stopped by the operator");
    }
    f.runtime.restartActor(f.context(), f.id, actor, "Restart");
    f.runtime.stopActor(f.context(), f.id, actor, "Stopped without a running turn");
    for (const messages of [f.primaryHistory(actor), f.history().actors[actor]])
      assert.equal(reasonCount(messages, "Stopped without a running turn"), 1);
  } finally { f.journal.close(); }
});

test("background prompts stay out of primary and actor chats while normal messages and resulting answers remain", () => {
  const f = fixture();
  try {
    const actor = f.coordinator.id;
    const first = f.start(actor, "How is the implementation going?");
    f.runtime.completeModelStep(f.context(actor, first), f.id, actor, { turnId: first, step: textStep("I am checking the progress.") });
    f.finish(actor, first);
    const queued = f.runtime.enqueueInput(f.context(), f.id, {
      actorId: actor, content: "Internal review task", presentation: "background",
    }).inputs.at(-1)!;
    const turn = f.runtime.startTurn(f.context(actor), f.id, actor, queued.id).turns.at(-1)!.id;
    f.runtime.completeModelStep(f.context(actor, turn), f.id, actor, { turnId: turn, step: textStep("The implementation continues.") });
    f.finish(actor, turn);
    const expected = ["How is the implementation going?", "I am checking the progress.", "The implementation continues."];
    assert.deepEqual(f.primaryHistory(actor).map((message) => message.text), [...expected.slice(0, 2), "New turn, triggered by an automatic input", expected[2]],
      "the primary chat only says that an automatic input started the turn");
    assert.deepEqual(f.history().actors[actor].map((message) => message.text), expected);
    assert.deepEqual(f.history().actors[actor].map((message) => message.role), ["user", "assistant", "assistant"]);
    const events = f.runtime.events(f.id);
    const replay = viewOf(project(events)!);
    assert.deepEqual(actorChatHistoryOf(replay, events), f.history());

    const plugins = chatHost();
    for (const rights of [["runs.read"], ["runs.read", "runs.inspect"]]) {
      const access = createAccessContext({ enabled: true, user: { id: "user", label: "User", rights } });
      assert.deepEqual(accessibleActorConversations(f.history(), access, plugins).actors[actor].map((message) => message.text), expected);
      const inputs = accessibleRunView(replay, access, plugins.accessProjections).inputs;
      assert.equal(inputs[0].content, "How is the implementation going?");
      assert.equal(inputs.find((input) => input.id === queued.id)?.content, access.can("runs.inspect") ? "Internal review task" : "");
    }
  } finally { f.journal.close(); }
});

for (const source of ["owner", "background", "actor"] as const) {
  test(`incoming ${source} inputs preserve the running actor response through completion and replay`, () => {
    const f = fixture();
    try {
      const actor = f.coordinator.id;
      const turn = f.start(actor, "First task");
      const senderTurn = source === "actor" ? f.start(f.reviewer.id, "Review the task") : undefined;
      f.runtime.completeModelStep(f.context(actor, turn), f.id, actor, { turnId: turn, step: textStep("Hello") });
      const before = f.history().actors[actor].at(-1)!;
      const incoming = source === "background"
        ? f.runtime.enqueueInput(f.context(), f.id, { actorId: actor, content: "Addition", presentation: "background" }).inputs.at(-1)!
        : f.input(actor, "Addition", source === "actor" ? f.reviewer.id : f.ownerId, senderTurn);
      assert.equal(f.history().actors[actor].find((message) => message.key === before.key)?.closed, before.closed);
      f.runtime.completeModelStep(f.context(actor, turn), f.id, actor, { turnId: turn, step: textStep(" team") });
      const continued = f.history().actors[actor];
      assert.deepEqual(continued.map((message) => message.text), source === "background"
        ? ["First task", "Hello team"]
        : ["First task", "Hello team", "Addition"]);
      assert.equal(continued[1].key, before.key);
      assert.equal(continued[1].sender, actor);
      assert.equal(continued[1].textCursor?.sequence, before.textCursor?.sequence);
      assert.equal(continued[1].textCursor?.offset, 9);
      if (source === "actor") assert.equal(continued[2].sender, f.reviewer.id);
      f.finish(actor, turn);
      assert.equal(f.history().actors[actor][1].closed, true);
      const next = f.runtime.startTurn(f.context(actor), f.id, actor, incoming.id).turns.at(-1)!.id;
      f.runtime.completeModelStep(f.context(actor, next), f.id, actor, { turnId: next, step: textStep("New answer") });
      f.finish(actor, next);
      const result = f.history();
      assert.deepEqual(result.actors[actor].filter((message) => message.sender === actor).map((message) => message.text), ["Hello team", "New answer"]);
      const events = f.runtime.events(f.id);
      assert.deepEqual(actorChatHistoryOf(viewOf(project(events)!), events), result);
    } finally { f.journal.close(); }
  });
}

test("shared action payloads preserve actor routing, primary asker labels and dismissal results", () => {
  const f = fixture();
  try {
    const actor = f.reviewer.id;
    const turn = f.start(actor, "Review");
    const question = f.runtime.proposeAction(f.context(actor, turn), f.id, {
      owner: "ragents.ask", title: "Which color?", payload: { questions: [{ question: "Which color?", header: "Color", options: [{ label: "Blue", description: "" }, { label: "Red", description: "" }], multiSelect: true }] },
    }).actions.at(-1)!;
    f.runtime.resolveAction(f.context(), f.id, question.id, { decision: "dismissed" });
    const primary = f.primaryHistory(f.coordinator.id).find((message) => message.role === "action")!;
    const actors = f.history().actors;
    const own = actors[actor].find((message) => message.role === "action")!;
    assert.equal(primary.text, "reviewer: Which color?");
    assert.equal(own.text, "Which color?");
    assert.equal(own.action?.owner, "ragents.ask");
    assert.deepEqual(own.action?.payload, { questions: [{ question: "Which color?", header: "Color", options: [{ label: "Blue", description: "" }, { label: "Red", description: "" }], multiSelect: true }] });
    assert.deepEqual(primary.action?.payload, own.action?.payload);
    assert.equal(own.action?.status, "dismissed");
    assert.equal(actors[f.coordinator.id].length, 0);
  } finally { f.journal.close(); }
});

test("delivered inputs retain senders and attachments while actions and stops stay with their actor", () => {
  const f = fixture();
  try {
    const a = f.coordinator.id, b = f.reviewer.id;
    const turn = f.start(a, "Planning");
    const published = f.runtime.publishArtifact(f.context(a, turn), f.id, { title: "notes.txt", mediaType: "text/plain", content: "Notes", previousVersionId: null });
    const artifact = published.artifacts[0];
    const deliveredInput = f.input(b, "Review the attachment", a, turn, [artifact.id]);
    const reviewerTurn = f.runtime.startTurn(f.context(b), f.id, b, deliveredInput.id).turns.at(-1)!.id;
    f.tool(b, reviewerTurn, "notes.txt");
    const question = f.runtime.proposeAction(f.context(a, turn), f.id, { owner: "ragents.ask", title: "Which color?", payload: { questions: [{ question: "Which color?", header: "Color", options: [{ label: "Blue", description: "" }, { label: "Red", description: "" }], multiSelect: true }] } }).actions[0];
    f.runtime.resolveAction(f.context(), f.id, question.id, { decision: "approved", result: { answers: [{ selected: ["Blue"] }] } });
    f.runtime.stopActor(f.context(), f.id, b, "Review stopped");
    const history = f.history();
    const delivered = history.actors[b].find((message) => message.text === "Review the attachment")!;
    assert.equal(delivered.sender, a);
    assert.equal(delivered.role, "assistant");
    assert.equal(delivered.bubble?.label, "Delivered by @coordinator");
    assert.deepEqual(delivered.attachments, [{ name: "notes.txt", mediaType: "text/plain", size: artifact.size, url: attachmentContentPath(f.id, artifact.id) }]);
    assert.deepEqual(history.actors[a].find((message) => message.role === "action")?.action?.result, { answers: [{ selected: ["Blue"] }] });
    assert.ok(history.actors[b].every((message) => message.role !== "action"));
    assert.equal(history.actors[b].at(-1)?.text, "Review stopped");
    assert.equal(history.actors[b].at(-1)?.sender, b);
    assert.equal(history.actors[b].find((message) => message.tool)?.tool?.result, "Review stopped");
    assert.equal(history.actors[b].find((message) => message.tool)?.tool?.isError, true);
    assert.throws(() => actorChatHistoryOf({ ...f.runtime.view(f.id), actors: f.runtime.view(f.id).actors.filter((actor) => actor.id !== a) }, f.runtime.events(f.id)), /actor.*is missing/);
  } finally { f.journal.close(); }
});

test("actor history endpoint returns the run snapshot and preserves explicit unavailable and missing-run errors", async () => {
  const f = fixture();
  try {
    f.start(f.coordinator.id, "Saved task");
    const request = async (id: string, session: ChatSessionLike) => {
      const provider = { get: async (value: string) => { assert.equal(value, id); return session; }, list: async () => [], delete: async () => {} };
      const history = coreMethods(coreSources(provider))
        .find((entry) => entry.contract.id === coreContracts.chat.actorHistory.id)!;
      try {
        return { status: 200, body: await history.execute({ runId: id } as never, methodContext()) as { error?: string } };
      } catch (error) {
        assert.ok(error instanceof DomainError);
        return { status: error.status, body: { error: error.message } };
      }
    };
    const success = await request(f.id, f.session());
    assert.equal(success.status, 200);
    assert.deepEqual(success.body, f.history());
    const missing = await request("missing-run", f.session("missing-run"));
    assert.equal(missing.status, 404);
    assert.match(missing.body.error ?? "", /run does not exist/);
    const unavailable = await request(f.id, { ...f.session(), running: false, subscribe: () => () => {}, send: () => {}, start: () => {}, stop: () => {} });
    assert.equal(unavailable.status, 404);
    assert.match(unavailable.body.error ?? "", /not available/);
    assert.throws(() => f.session("missing-run").actorConversations(), (error) => error instanceof DomainError && error.status === 404);
  } finally { f.journal.close(); }
});

test("a message steered into the running turn is marked in the primary chat and the actor history", () => {
  const f = fixture();
  try {
    const agent = f.runtime.spawnAgent(f.context(), f.id, {
      handle: "steerable", displayName: "steerable", prompt: "", grants: allGrants(), toolNames: [],
      execution: executionFor("steerable", { profile: "agent", isolateWorkspace: false }),
    }).actors.find((actor) => actor.handle === "steerable")!;
    f.runtime.selectPrimaryActor(f.context(), f.id, agent.id);
    const turn = f.start(agent.id, "Build the page.");
    const steered = f.input(agent.id, "Use blue instead of red.");
    const users = (messages: Message[]) => messages.filter((message) => message.role === "user").map((message) => [message.text, message.steered === true]);
    assert.deepEqual(users(f.primaryHistory(agent.id)), [["Build the page.", false], ["Use blue instead of red.", false]]);
    f.runtime.steerInputs(f.context(agent.id, turn), f.id, agent.id, { turnId: turn, inputIds: [steered.id] });
    assert.deepEqual(users(f.primaryHistory(agent.id)), [["Build the page.", false], ["Use blue instead of red.", true]]);
    assert.deepEqual(users(f.history().actors[agent.id]!), [["Build the page.", false], ["Use blue instead of red.", true]]);
  } finally { f.journal.close(); }
});
