import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { Type } from "typebox";
import { defineChannel, defineOperation, RPC_ERROR_CODES, RpcError } from "@ragents/engine";
import { RpcClient } from "../src/client.ts";

const greet = defineOperation({ id: "test.greet", description: "Greets", input: Type.Object({ name: Type.String() }), result: Type.Object({ text: Type.String() }) });
const slow = defineOperation({ id: "test.slow", description: "Waits", input: Type.Object({}), result: Type.Object({ aborted: Type.Boolean() }) });
const clientEcho = defineOperation({ id: "test.client.echo", description: "The client answers", implementedBy: "client", input: Type.Object({ value: Type.String() }), result: Type.Object({ value: Type.String() }) });
const ticks = defineChannel({ id: "test.ticks", description: "Counts", params: Type.Object({ runId: Type.String() }), message: Type.Object({ tick: Type.Number() }) });

const until = async (condition: () => boolean, timeoutMs = 3000) => {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("Condition was not met.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("a stream that stays silent counts as lost and is opened again", async (t) => {
  const opened: number[] = [];
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/rpc/stream")) {
      opened.push(Date.now());
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`event: hello\ndata: ${JSON.stringify({ connection: `silent-${opened.length}` })}\n\n`);
      return;
    }
    response.writeHead(404).end();
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server without port");
  const client = new RpcClient({ baseUrl: `http://127.0.0.1:${address.port}`, retryDelayMs: 20, idleTimeoutMs: 150 });
  const statuses: string[] = [];
  client.onStatus((status) => statuses.push(status.kind === "retrying" ? `retrying: ${status.message}` : status.kind));
  t.after(client.handle(clientEcho, ({ value }) => ({ value })));
  t.after(() => client.close());
  await until(() => opened.length >= 2);
  assert.ok(statuses.some((status) => /^retrying: The event stream has been silent for/.test(status)), statuses.join(", "));
});

for (const headersReceived of [false, true]) {
  test(`connection timeout covers ${headersReceived ? "waiting for hello" : "waiting for headers"}`, async (t) => {
    let opens = 0;
    let aborts = 0;
    const client = new RpcClient({ connectTimeoutMs: 30, idleTimeoutMs: 1000, retryDelayMs: 10, fetch: async (_input, init) => {
      opens += 1;
      if (headersReceived) return new Response(new ReadableStream({ start(stream) {
        stream.enqueue(new TextEncoder().encode(": ping\n\n"));
        init?.signal?.addEventListener("abort", () => { aborts += 1; stream.close(); });
      } }));
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => { aborts += 1; reject(new Error("Aborted")); }));
    } });
    t.after(() => client.close());
    t.after(client.handle(clientEcho, ({ value }) => ({ value })));
    await until(() => opens >= 2);
    assert.ok(aborts >= 1);
  });
}

const channelFixture = (t: TestContext, subscribe: (channel: string, attempt: number) => unknown) => {
  const attempts = new Map<string, number>();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const client = new RpcClient({ retryDelayMs: 30, idleTimeoutMs: 1000, requestTimeoutMs: 100, fetch: async (input, init) => {
    if (String(input).endsWith("/rpc/stream")) return new Response(new ReadableStream({ start(stream) {
      streams.push(stream);
      stream.enqueue(new TextEncoder().encode(`event: hello\ndata: {"connection":"connection-${streams.length}"}\n\n`));
      init?.signal?.addEventListener("abort", () => { try { stream.close(); } catch {} });
    } }));
    const request = JSON.parse(String(init?.body));
    if (request.method === "rpc.subscribe") {
      const channel = request.params.channel as string;
      const attempt = (attempts.get(channel) ?? 0) + 1;
      attempts.set(channel, attempt);
      const outcome = subscribe(channel, attempt);
      return Response.json({ jsonrpc: "2.0", id: request.id, ...(outcome instanceof Error ? { error: { code: -32603, message: outcome.message } } : { result: outcome }) });
    }
    return Response.json({ jsonrpc: "2.0", id: request.id, result: null });
  } });
  t.after(() => client.close());
  const emit = (subscription: string, tick: number) => streams.at(-1)!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "rpc.event", params: { subscription, channel: ticks.id, message: { tick } } })}\n\n`));
  return { client, attempts, streams, emit };
};

const otherTicks = defineChannel({ id: "test.otherTicks", description: "Other counts", params: Type.Object({ runId: Type.String() }), message: Type.Object({ tick: Type.Number() }) });

test("a failed channel retries on the same connection and exposes its own error", async (t) => {
  const f = channelFixture(t, (channel, attempt) => channel === ticks.id && attempt === 1 ? new Error("Temporary channel failure") : { subscription: channel });
  const errors: string[] = [];
  const seen: number[] = [];
  t.after(f.client.subscribe(ticks, { runId: "run-1" }, ({ tick }) => seen.push(tick), (message) => errors.push(message)));
  t.after(f.client.subscribe(otherTicks, { runId: "run-1" }, ({ tick }) => seen.push(tick)));
  await until(() => errors.length === 1);
  assert.equal(f.client.status.kind, "connected");
  assert.ok(f.client.status.kind === "connected" && f.client.status.channelErrors?.some((error) => error.channel === ticks.id));
  f.emit(otherTicks.id, 1);
  await until(() => seen.length === 1);
  await until(() => f.attempts.get(ticks.id) === 2 && f.client.status.kind === "connected" && !f.client.status.channelErrors);
  f.emit(ticks.id, 2);
  await until(() => seen.length === 2);
  assert.deepEqual(seen, [1, 2]);
  assert.equal(f.streams.length, 1);
  assert.equal(f.attempts.get(otherTicks.id), 1);
});

test("unsubscribing a failed channel clears its pending retry", async (t) => {
  const f = channelFixture(t, () => new Error("Temporary channel failure"));
  const errors: string[] = [];
  const release = f.client.subscribe(ticks, { runId: "run-1" }, () => undefined, (message) => errors.push(message));
  t.after(f.client.handle(clientEcho, ({ value }) => ({ value })));
  await until(() => errors.length === 1);
  release();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(f.attempts.get(ticks.id), 1);
  assert.equal(f.streams.length, 1);
});

test("throwing message and error callbacks preserve healthy channels and stream retries", async (t) => {
  const f = channelFixture(t, (channel) => ({ subscription: channel }));
  const reported: string[] = [];
  const logging = t.mock.method(console, "error", (message: string) => reported.push(message));
  const healthy: number[] = [];
  t.after(f.client.subscribe(ticks, { runId: "run-1" }, () => { throw new Error("Broken callback"); }, () => { throw new Error("Broken error callback"); }));
  t.after(f.client.subscribe(otherTicks, { runId: "run-1" }, ({ tick }) => healthy.push(tick)));
  await until(() => f.attempts.size === 2);
  f.emit(ticks.id, 1);
  f.emit(otherTicks.id, 2);
  await until(() => healthy.length === 1);
  assert.deepEqual(healthy, [2]);
  assert.equal(f.client.status.kind, "connected");
  assert.equal(f.streams.length, 1);
  f.streams[0]!.close();
  await until(() => f.streams.length === 2);
  assert.ok(reported.some((message) => message.includes("Broken error callback")));
  logging.mock.restore();
});

test("cancellation bypasses a blocked notification without reordering unrelated progress and responses", async (t) => {
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let finishProgress: (() => void) | undefined;
  const sent: Array<{ id?: number; method?: string; params?: { id?: number } }> = [];
  const client = new RpcClient({ requestTimeoutMs: 300, fetch: async (input, init) => {
    if (String(input).endsWith("/rpc/stream")) return new Response(new ReadableStream({ start(controller) {
      stream = controller;
      controller.enqueue(new TextEncoder().encode('event: hello\ndata: {"connection":"active"}\n\n'));
      init?.signal?.addEventListener("abort", () => { try { controller.close(); } catch {} });
    } }));
    const message = JSON.parse(String(init?.body));
    sent.push(message);
    if (message.method === "rpc.progress" && message.params.id === 100) {
      return new Promise<Response>((resolve) => { finishProgress = () => resolve(new Response(null, { status: 202 })); });
    }
    if (message.method === slow.id) {
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("Aborted"))));
    }
    return new Response(null, { status: 202 });
  } });
  t.after(() => { finishProgress?.(); client.close(); });
  t.after(client.handle(clientEcho, ({ value }, context) => { context.progress(value); return { value }; }));
  await until(() => client.status.kind === "connected");
  const request = (id: number) => stream!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ jsonrpc: "2.0", id, method: clientEcho.id, params: { value: String(id) } })}\n\n`));
  request(100);
  await until(() => finishProgress !== undefined);
  const pending = client.call(slow, {}, { timeoutMs: 40 });
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.timeout);
  request(101);
  await rejected;
  await until(() => sent.some((message) => message.method === "rpc.cancel"));
  assert.equal(sent.some((message) => message.method === "rpc.progress" && message.params?.id === 101), false);
  assert.equal(sent.some((message) => message.id === 100 && message.method === undefined), false);
  finishProgress!();
  await until(() => sent.some((message) => message.id === 101 && message.method === undefined));
  assert.deepEqual(sent.filter((message) => message.method !== slow.id && message.method !== "rpc.cancel").map((message) => [message.method ?? "response", message.params?.id ?? message.id]), [
    ["rpc.progress", 100], ["response", 100], ["rpc.progress", 101], ["response", 101],
  ]);
});

test("asynchronous subscriber, error, status and connection callbacks cannot tear down the shared stream", async (t) => {
  const f = channelFixture(t, (channel) => ({ subscription: channel }));
  const errors: string[] = [];
  t.mock.method(console, "error", (message: string) => errors.push(message));
  const healthy: number[] = [];
  t.after(f.client.onStatus(async () => { throw new Error("Async status failure"); }));
  t.after(f.client.onConnected(async () => { throw new Error("Async connection failure"); }));
  t.after(f.client.subscribe(ticks, { runId: "run-1" }, async () => { throw new Error("Async message failure"); }, async () => { throw new Error("Async error failure"); }));
  t.after(f.client.subscribe(otherTicks, { runId: "run-1" }, ({ tick }) => healthy.push(tick)));
  await until(() => f.attempts.size === 2);
  f.emit(ticks.id, 1);
  f.emit(otherTicks.id, 2);
  await until(() => healthy.length === 1 && errors.some((message) => message.includes("Async error failure")));
  assert.deepEqual(healthy, [2]);
  assert.equal(f.client.status.kind, "connected");
  assert.equal(f.streams.length, 1);
  f.streams[0]!.close();
  await until(() => f.streams.length === 2);
  assert.ok(errors.some((message) => message.includes("Async status failure")));
  assert.ok(errors.some((message) => message.includes("Async connection failure")));
});

test("a synchronous close from a retry status listener prevents reconnecting retained consumers", async (t) => {
  let opened = 0;
  let closed = false;
  const client = new RpcClient({ retryDelayMs: 20, fetch: async () => { opened += 1; throw new Error("Connection failed"); } });
  t.after(() => client.close());
  t.after(client.onStatus((status) => {
    if (status.kind !== "retrying") return;
    client.close();
    closed = true;
  }));
  t.after(client.handle(clientEcho, ({ value }) => ({ value })));
  await until(() => closed);
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(client.status.kind, "idle");
  assert.equal(opened, 1, "close clears the owned retry timer even inside the status callback");
});

test("aborting while reading response JSON reports cancellation instead of an HTTP failure", async (t) => {
  let bodyOpened = false;
  const client = new RpcClient({ fetch: async (_input, init) => new Response(new ReadableStream({ start(stream) {
    bodyOpened = true;
    stream.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0",'));
    init?.signal?.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")));
  } }), { headers: { "content-type": "application/json" } }) });
  t.after(() => client.close());
  const controller = new AbortController();
  const pending = client.call(greet, { name: "Alice" }, { signal: controller.signal });
  await until(() => bodyOpened);
  controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.cancelled);
});
