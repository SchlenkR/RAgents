import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { Type } from "typebox";
import {
  ChannelContributionRegistry,
  createAccessContext,
  defineChannel,
  defineOperation,
  DomainError,
  implement,
  implementChannel,
  MethodContributionRegistry,
  RPC_ERROR_CODES,
  RpcError,
} from "@ragents/engine";
import { RpcClient, type RpcClientOptions } from "@ragents/rpc-client";
import { RpcDispatcher } from "../src/rpc/dispatcher.ts";
import { RpcHttpTransport } from "../src/rpc/http-transport.ts";

const greet = defineOperation({ id: "test.greet", description: "Greets", input: Type.Object({ name: Type.String() }), result: Type.Object({ text: Type.String() }) });
const fail = defineOperation({ id: "test.fail", description: "Fails", input: Type.Object({}), result: Type.Null() });
const slow = defineOperation({ id: "test.slow", description: "Waits", input: Type.Object({}), result: Type.Object({ aborted: Type.Boolean() }) });
const callback = defineOperation({ id: "test.callback", description: "Calls the client", input: Type.Object({ value: Type.String() }), result: Type.Object({ value: Type.String() }) });
const clientEcho = defineOperation({ id: "test.client.echo", description: "The client answers", implementedBy: "client", input: Type.Object({ value: Type.String() }), result: Type.Object({ value: Type.String() }) });
const ticks = defineChannel({ id: "test.ticks", description: "Counts", params: Type.Object({ runId: Type.String() }), message: Type.Object({ tick: Type.Number() }) });

const fixture = async (t: TestContext, options: RpcClientOptions = {}) => {
  const methods = new MethodContributionRegistry();
  const channels = new ChannelContributionRegistry();
  const emitters = new Map<string, (message: { tick: number }) => void>();
  const stopped: string[] = [];
  const slowSignals: AbortSignal[] = [];
  methods.register("test", [
    implement(greet, ({ name }) => ({ text: `Hello ${name}` })),
    implement(fail, () => { throw new DomainError("run-not-found", "No run", 404); }),
    implement(slow, (_input, context) => {
      slowSignals.push(context.signal);
      return new Promise((resolve) => context.signal.addEventListener("abort", () => resolve({ aborted: true })));
    }),
    implement(callback, ({ value }, context) => context.connection.call(clientEcho, { value })),
  ]);
  channels.register("test", [implementChannel(ticks, ({ runId }, emit) => {
    emitters.set(runId, emit);
    emit({ tick: 0 });
    return () => { emitters.delete(runId); stopped.push(runId); };
  })]);
  let unauthorized = false;
  const transport = new RpcHttpTransport({ dispatcher: new RpcDispatcher({ methods, channels }) });
  const server = createServer((request, response) => {
    if (unauthorized) { response.writeHead(401, { "content-type": "application/json" }); response.end(JSON.stringify({ error: "Please sign in.", code: "login-required" })); return; }
    const url = new URL(request.url ?? "/", "http://host");
    void transport.handle(request, response, url, createAccessContext({ enabled: false, user: null }), true);
  });
  t.after(() => { transport.close(); server.closeAllConnections(); server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server without port");
  const client = new RpcClient({ baseUrl: `http://127.0.0.1:${address.port}`, retryDelayMs: 50, ...options });
  t.after(() => client.close());
  return { client, emitters, stopped, slowSignals, transport, setUnauthorized: (value: boolean) => { unauthorized = value; } };
};

const until = async (condition: () => boolean, timeoutMs = 3000) => {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("Condition was not met.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("calls, failures and cancellation work without a stream", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.client.call(greet, { name: "Alice" }), { text: "Hello Alice" });
  await assert.rejects(f.client.call(fail, {}), (error: unknown) => error instanceof RpcError && error.domainCode === "run-not-found" && error.status === 404);
  const controller = new AbortController();
  const pending = f.client.call(slow, {}, { signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 30));
  controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.cancelled);
  await until(() => f.slowSignals[0]?.aborted === true);
  assert.equal(f.client.status.kind, "idle");
});

test("subscriptions flow over the stream, survive a reconnect and end with unsubscribe", async (t) => {
  const f = await fixture(t);
  const seen: number[] = [];
  const errors: string[] = [];
  const release = f.client.subscribe(ticks, { runId: "run-1" }, (message) => seen.push(message.tick), (message) => errors.push(message));
  await until(() => seen.length === 1);
  assert.deepEqual(seen, [0]);
  f.emitters.get("run-1")!({ tick: 1 });
  await until(() => seen.length === 2);
  assert.equal(f.client.status.kind, "connected");

  const connections: string[] = [];
  f.client.onConnected(() => connections.push(f.client.connection!));
  f.transport.close();
  await until(() => f.client.status.kind === "retrying");
  assert.ok(errors.length > 0);
  await until(() => f.client.status.kind === "connected" && connections.length === 1);
  await until(() => seen.length === 3);
  assert.deepEqual(seen, [0, 1, 0]);
  release();
  await until(() => f.stopped.length === 2);
  await until(() => f.client.status.kind === "idle");
});

test("the server calls back into the client over the stream", async (t) => {
  const f = await fixture(t);
  const release = f.client.handle(clientEcho, ({ value }) => ({ value: `${value}-pong` }));
  await until(() => f.client.status.kind === "connected");
  assert.deepEqual(await f.client.call(callback, { value: "ping" }), { value: "ping-pong" });
  release();
  await until(() => f.client.status.kind === "idle");
});

test("a 401 stops the stream as unauthorized until connect is called again", async (t) => {
  const f = await fixture(t);
  f.setUnauthorized(true);
  await assert.rejects(f.client.call(greet, { name: "x" }), (error: unknown) => error instanceof RpcError && error.domainCode === "login-required" && error.status === 401);
  f.client.subscribe(ticks, { runId: "r" }, () => undefined);
  await until(() => f.client.status.kind === "unauthorized");
  f.setUnauthorized(false);
  f.client.connect();
  await until(() => f.client.status.kind === "connected");
});

test("a lost stream aborts the handlers still running for the server", async (t) => {
  const f = await fixture(t);
  const aborted: boolean[] = [];
  const release = f.client.handle(clientEcho, (_input, context) => new Promise((resolve) => {
    context.signal.addEventListener("abort", () => { aborted.push(true); resolve({ value: "too late" }); });
  }));
  t.after(release);
  await until(() => f.client.status.kind === "connected");
  void f.client.call(callback, { value: "ping" }).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(aborted, []);
  f.transport.close();
  await until(() => aborted.length === 1);
});

for (const withStream of [false, true]) {
  for (const cancellation of ["abort", "timeout"] as const) {
    test(`client ${cancellation} reaches the server handler ${withStream ? "with" : "without"} a stream`, async (t) => {
      const f = await fixture(t, { requestTimeoutMs: 150 });
      if (withStream) {
        t.after(f.client.handle(clientEcho, ({ value }) => ({ value })));
        await until(() => f.client.status.kind === "connected");
      }
      const controller = new AbortController();
      const pending = f.client.call(slow, {}, { signal: controller.signal });
      const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === (cancellation === "abort" ? RPC_ERROR_CODES.cancelled : RPC_ERROR_CODES.timeout));
      await until(() => f.slowSignals.length === 1);
      assert.equal(f.slowSignals[0]!.aborted, false);
      if (cancellation === "abort") controller.abort();
      await rejected;
      await until(() => f.slowSignals[0]!.aborted);
    });
  }
}

test("stream loss cancels bound POST handlers and requests immediately", async (t) => {
  const f = await fixture(t);
  t.after(f.client.handle(clientEcho, ({ value }) => ({ value })));
  await until(() => f.client.status.kind === "connected");
  const pending = f.client.call(slow, {}, { timeoutMs: null });
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.connectionClosed);
  await until(() => f.slowSignals.length === 1);
  f.transport.close();
  await rejected;
  assert.equal(f.slowSignals[0]!.aborted, true);
});

test("an explicit client close cancels bound calls while streamless calls remain available", async (t) => {
  const f = await fixture(t);
  const release = f.client.handle(clientEcho, ({ value }) => ({ value }));
  await until(() => f.client.status.kind === "connected");
  const pending = f.client.call(slow, {}, { timeoutMs: null });
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.connectionClosed);
  await until(() => f.slowSignals.length === 1);
  f.client.close();
  await rejected;
  await until(() => f.slowSignals[0]!.aborted);
  release();
  assert.deepEqual(await f.client.call(greet, { name: "Alice" }), { text: "Hello Alice" });
});

test("explicit close cancels streamless pending calls and permits later requests", async (t) => {
  const f = await fixture(t);
  const pending = f.client.call(slow, {}, { timeoutMs: null });
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.connectionClosed);
  await until(() => f.slowSignals.length === 1);
  f.client.close();
  await rejected;
  await until(() => f.slowSignals[0]!.aborted);
  assert.deepEqual(await f.client.call(greet, { name: "Alice" }), { text: "Hello Alice" });
});

test("releasing the last stream consumer preserves a streamless request already in flight", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  const pending = f.client.call(slow, {}, { signal: controller.signal, timeoutMs: null });
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.cancelled);
  await until(() => f.slowSignals.length === 1);
  const release = f.client.handle(clientEcho, ({ value }) => ({ value }));
  await until(() => f.client.status.kind === "connected");
  release();
  assert.equal(f.client.status.kind, "idle");
  assert.equal(f.slowSignals[0]!.aborted, false);
  controller.abort();
  await rejected;
  await until(() => f.slowSignals[0]!.aborted);
});

test("a late callback from the old connection cannot answer a new callback with its reused request ID", async (t) => {
  const f = await fixture(t);
  const handlers: Array<{ signal: AbortSignal; finish: () => void }> = [];
  t.after(f.client.handle(clientEcho, ({ value }, context) => new Promise((resolve) => {
    handlers.push({ signal: context.signal, finish: () => resolve({ value }) });
  })));
  await until(() => f.client.status.kind === "connected");
  const oldConnection = f.client.connection;
  const first = f.client.call(callback, { value: "old" }, { timeoutMs: null });
  const firstRejected = assert.rejects(first, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.connectionClosed);
  await until(() => handlers.length === 1);
  f.transport.close();
  await firstRejected;
  await until(() => f.client.status.kind === "connected" && f.client.connection !== oldConnection);
  let secondSettled = false;
  const second = f.client.call(callback, { value: "new" }, { timeoutMs: null });
  void second.then(() => { secondSettled = true; }, () => { secondSettled = true; });
  const secondRejected = assert.rejects(second, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.connectionClosed);
  await until(() => handlers.length === 2);
  handlers[0]!.finish();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(secondSettled, false, "the old handler cannot satisfy the new callback");
  f.transport.close();
  await secondRejected;
  await until(() => handlers[1]!.signal.aborted);
  handlers[1]!.finish();
});

test("an abort before HTTP dispatch sends no mutation and keeps later requests available", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  const pending = f.client.call(slow, {}, { signal: controller.signal, timeoutMs: null });
  controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof RpcError && error.code === RPC_ERROR_CODES.cancelled);
  assert.deepEqual(f.slowSignals, []);
  assert.deepEqual(await f.client.call(greet, { name: "Alice" }), { text: "Hello Alice" });
});
