import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { subscribeRunView } from "../src/RunStore.ts";
import { applyEvent, type Message } from "@schlenkr/quassel/events";
import { PluginRegistry } from "../src/PluginRegistry.tsx";
import { sendActorMessage } from "../src/api.ts";
import { sendChatMessage } from "../src/chat/requests.ts";
import { runSuggestions, subscribeRunSuggestions, visibleChatMessages } from "../src/chat/suggestions.ts";
import { webPlugin } from "../../../plugins/ragents.suggestions/web/index.tsx";

interface RpcCall {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

interface PendingRequest {
  method: string;
  params: Record<string, unknown>;
  resolve: (result: unknown) => void;
  fail: (message: string) => void;
}

function fixture(t: TestContext) {
  const requests: PendingRequest[] = [];
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
  const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const closers: (() => void)[] = [];
  t.after(() => { for (const close of closers) close(); });
  let deliver: ((chunk: string) => void) | undefined;
  const channels: string[] = [];
  const answer = (id: number, result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
  class Source extends EventTarget {
    closed = false;
    constructor() {
      super();
      deliver = (data) => { if (!this.closed) this.dispatchEvent(new MessageEvent("message", { data })); };
      queueMicrotask(() => {
        if (this.closed) return;
        this.dispatchEvent(new Event("open"));
        this.dispatchEvent(new MessageEvent("hello", { data: JSON.stringify({ connection: "test" }) }));
      });
    }
    close() { this.closed = true; }
  }
  for (const [key, value] of Object.entries({
    document: visibility,
    EventSource: Source,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const call = JSON.parse(String(init.body)) as RpcCall;
    if (call.method === "rpc.subscribe") {
      const subscription = `subscription-${call.id}`;
      channels.push(subscription);
      return answer(call.id, { subscription });
    }
    if (call.method === "rpc.cancel") return new Response(null, { status: 204 });
    if (call.method === "rpc.unsubscribe") return answer(call.id, null);
    return new Promise<Response>((resolve) => requests.push({
      method: call.method, params: call.params,
      resolve: (result) => resolve(answer(call.id, result)),
      fail: (message) => resolve(Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32000, message } })),
    }));
  });
  const views: unknown[] = [];
  const errors: (string | undefined)[] = [];
  const conversations: unknown[] = [];
  const settled = async () => { for (let round = 0; round < 12; round++) await setImmediate(); };
  const subscribe = async (id: string, includeConversations = false) => {
    const close = subscribeRunView(id, (view) => views.push(view), (error) => errors.push(error),
      includeConversations ? (value) => conversations.push(value) : undefined);
    closers.push(close);
    await settled();
    return close;
  };
  const emit = async (kind: string, channel = channels.length - 1) => {
    deliver?.(JSON.stringify({ jsonrpc: "2.0", method: "rpc.event", params: { subscription: channels[channel], channel: "ragents.run", message: { kind } } }));
    await settled();
  };
  const watchSuggestions = async (enabled = true) => {
    const registry = new PluginRegistry({
      plugins: enabled ? [webPlugin] : [], product: { id: "test", title: "Test" }, brand: { title: "Test" }, startEntries: [],
    }, new Map([[webPlugin.id, { hiddenToolNames: ["suggest_replies"] }]]));
    const close = subscribeRunSuggestions("demo", registry.chatSuggestions, () => {});
    closers.push(close);
    await settled();
    return { close, source: registry.chatSuggestions };
  };
  const tick = async (ms = 2000) => {
    t.mock.timers.tick(ms);
    await settled();
  };
  const visible = async (state: string) => {
    visibility.visibilityState = state;
    visibility.dispatchEvent(new Event("visibilitychange"));
    await settled();
  };
  return { requests, channels, views, errors, conversations, subscribe, watchSuggestions, emit, settled, tick, visible };
}

test("run chats share one suggestions read on ready, refresh on change, and reload the latest replies", async (t) => {
  const f = fixture(t);
  const first = await f.watchSuggestions();
  const second = await f.watchSuggestions();
  assert.equal(f.channels.length, 1);
  assert.equal(f.requests.length, 0);
  await f.emit("ready");
  assert.equal(f.requests[0].method, "ragents.suggestions.current");
  assert.deepEqual(f.requests[0].params, { runId: "demo" });
  const replies = ["Compare the options.", "Show an example."];
  f.requests[0].resolve({ suggestions: replies });
  await f.settled();
  assert.deepEqual(runSuggestions("demo"), replies);
  await f.emit("run");
  await f.tick();
  f.requests[1].resolve({ suggestions: [] });
  await f.settled();
  assert.deepEqual(runSuggestions("demo"), []);
  first.close();
  second.close();
  assert.equal(runSuggestions("demo"), undefined);
  await f.watchSuggestions();
  await f.emit("ready");
  f.requests[2].resolve({ suggestions: replies });
  await f.settled();
  assert.deepEqual(runSuggestions("demo"), replies);
});

test("sending clears all suggestions before either chat send finishes and discards older reads", async (t) => {
  const f = fixture(t);
  await f.watchSuggestions();
  await f.emit("ready");
  f.requests[0].resolve({ suggestions: ["Show an example."] });
  await f.settled();
  assert.deepEqual(runSuggestions("demo"), ["Show an example."]);
  await f.emit("run");
  await f.tick();
  const stale = f.requests[1];
  const primary = sendChatMessage("demo", "Show an example.");
  assert.deepEqual(runSuggestions("demo"), []);
  const actor = sendActorMessage("demo", "worker", "Check the example.");
  stale.resolve({ suggestions: ["A stale reply."] });
  await f.emit("run");
  await f.tick();
  assert.deepEqual(runSuggestions("demo"), []);
  assert.deepEqual(f.requests.slice(2).map((call) => call.method), ["ragents.chat.send", "ragents.chat.sendToActor"]);
  f.requests[2].resolve(null);
  await primary;
  await f.tick();
  assert.equal(f.requests.length, 4);
  f.requests[3].resolve(null);
  await actor;
  await f.tick(0);
  f.requests[4].resolve({ suggestions: ["Review the example."] });
  await f.settled();
  assert.deepEqual(runSuggestions("demo"), ["Review the example."]);
});

test("chat steps hide configured tool calls and their results only with the plugin", async (t) => {
  const f = fixture(t);
  const off = await f.watchSuggestions(false);
  await f.tick();
  assert.equal(f.channels.length, 0);
  assert.equal(f.requests.length, 0);
  const { source } = await f.watchSuggestions();
  const visible = (messages: Message[]) => visibleChatMessages(messages, source).map((message) => message.tool ?? message.text);
  const ordinary = { id: "a", name: "lookup", arguments: "{}" };
  const messages = applyEvent(applyEvent([], { kind: "tool", ...ordinary }), { kind: "tool", id: "b", name: "suggest_replies", arguments: "{}" });
  assert.deepEqual(visible(messages), [ordinary]);
  const results = applyEvent(applyEvent(messages, { kind: "tool-result", id: "b", result: "null" }), { kind: "tool-result", id: "a", result: "Found" });
  assert.deepEqual(visible(results), [{ ...ordinary, result: "Found", isError: undefined }]);
  assert.equal(visibleChatMessages(results, off.source), results);
});

test("slow run responses stay visible during continuous channel events", async (t) => {
  const f = fixture(t);
  await f.subscribe("new-run");
  for (let index = 0; index < 12; index++) {
    await f.emit("run");
    await f.tick();
  }
  assert.equal(f.requests.length, 1, "a running request is not overtaken by further requests");
  f.requests[0]!.resolve({ id: "new-run", revision: 1 });
  await f.settled();
  assert.deepEqual(f.views, [{ id: "new-run", revision: 1 }]);
  await f.tick(0);
  assert.equal(f.requests.length, 2, "all intermediate events result in one follow-up request");
  await f.emit("run");
  await f.tick();
  f.requests[1]!.resolve({ id: "new-run", revision: 2 });
  await f.settled();
  assert.equal(f.views.length, 2);
  await f.tick(0);
  assert.equal(f.requests.length, 3);
});

test("a run that has not started yet is loaded even on an early ready event", async (t) => {
  const f = fixture(t);
  await f.subscribe("new-run");
  await f.emit("ready");
  await f.tick();
  f.requests[0]!.resolve(null);
  await f.settled();
  assert.deepEqual(f.views, [undefined]);
  await f.tick(0);
  f.requests[1]!.resolve({ id: "new-run" });
  await f.settled();
  assert.deepEqual(f.views, [undefined, { id: "new-run" }]);
});

test("unsubscribing discards late responses and already queued channel events", async (t) => {
  const f = fixture(t);
  const close = await f.subscribe("old-run");
  await f.emit("run");
  close();
  await f.subscribe("new-run");
  f.requests[1]!.resolve({ id: "new-run" });
  await f.settled();
  f.requests[0]!.resolve({ id: "old-run" });
  await f.emit("ready", 0);
  await f.emit("run", 0);
  await f.tick();
  await f.settled();
  assert.deepEqual(f.views, [{ id: "new-run" }]);
  assert.deepEqual(f.errors, [undefined]);
  assert.equal(f.requests.length, 2);
});

test("failed run queries report the error and allow the next refresh", async (t) => {
  const f = fixture(t);
  await f.subscribe("new-run");
  f.requests[0]!.fail("Unreachable");
  await f.settled();
  assert.deepEqual(f.views, []);
  assert.deepEqual(f.errors, ["Unreachable"]);
  await f.emit("run");
  await f.tick();
  f.requests[1]!.resolve({ id: "new-run" });
  await f.settled();
  assert.deepEqual(f.views, [{ id: "new-run" }]);
  assert.equal(f.errors.at(-1), undefined);
});

test("actor histories refresh with run events and discard results after changing runs", async (t) => {
  const f = fixture(t);
  const close = await f.subscribe("trace-run", true);
  f.requests[0]!.resolve({ id: "trace-run", revision: 4 });
  await f.settled();
  assert.equal(f.requests[1]!.method, "ragents.chat.actorHistory");
  const actors = { coordinator: [{ key: "tool", role: "tool", text: "read" }] };
  f.requests[1]!.resolve({ revision: 4, actors });
  await f.settled();
  assert.deepEqual(f.conversations, [actors]);
  assert.equal(f.views.length, 1);
  await f.emit("run");
  await f.tick();
  f.requests[2]!.resolve({ id: "trace-run", revision: 5 });
  await f.settled();
  close();
  f.requests[3]!.resolve({ revision: 5, actors: {} });
  await f.settled();
  assert.deepEqual(f.conversations, [actors]);
  assert.equal(f.views.length, 1);
});

test("actor history failures are visible and do not replace an existing history", async (t) => {
  const f = fixture(t);
  await f.subscribe("trace-run", true);
  f.requests[0]!.resolve({ id: "trace-run", revision: 4 });
  await f.settled();
  f.requests[1]!.fail("Conversation unreachable");
  await f.settled();
  assert.deepEqual(f.conversations, []);
  assert.deepEqual(f.errors, ["Conversation unreachable"]);
  await f.emit("run");
  await f.tick();
  f.requests[2]!.resolve({ id: "trace-run", revision: 5 });
  await f.settled();
  f.requests[3]!.resolve({ revision: 5, actors: {} });
  await f.settled();
  assert.deepEqual(f.conversations, [{}]);
  assert.equal(f.errors.at(-1), undefined);
});

test("hiding during a run query defers actor history until one visible refresh", async (t) => {
  const f = fixture(t);
  await f.subscribe("trace-run", true);
  await f.visible("hidden");
  f.requests[0].resolve({ id: "trace-run", revision: 4 });
  await f.settled();
  for (let index = 0; index < 10; index++) await f.emit("run");
  await f.tick(10_000);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.views, []);
  await f.visible("visible");
  await f.tick(0);
  assert.equal(f.requests.length, 2);
  f.requests[1].resolve({ id: "trace-run", revision: 5 });
  await f.settled();
  assert.equal(f.requests[2].method, "ragents.chat.actorHistory");
  f.requests[2].resolve({ revision: 5, actors: {} });
  await f.settled();
  assert.deepEqual(f.views, [{ id: "trace-run", revision: 5 }]);
  assert.deepEqual(f.conversations, [{}]);
});
