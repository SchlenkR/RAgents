import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import type { TerminalState } from "@microsoft/agent-host-protocol";
import { WebSocket } from "ws";
import { startAgentHost, type AgentHostServer, type SessionEvent } from "../src/index.ts";
import { chatUri, partText, sessionUri, TestClient, until } from "./client.ts";
import { FakeBackend } from "./fake-backend.ts";

const TOKEN = "test-connection-token";

interface Fixture {
  readonly backend: FakeBackend;
  readonly host: AgentHostServer;
  readonly folder: string;
  readonly connect: (id?: string) => Promise<TestClient>;
}

const start = async (t: TestContext, prepare?: (backend: FakeBackend, folder: string) => void): Promise<Fixture> => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-host-")));
  const folder = path.join(root, "demo project");
  mkdirSync(folder);
  const backend = new FakeBackend();
  prepare?.(backend, folder);
  const host = await startAgentHost({ backend, dataDirectory: path.join(root, "data"), port: 0, token: TOKEN });
  const clients: TestClient[] = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await host.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { backend, host, folder, connect: async (id) => { const client = await TestClient.connect(host.url, TOKEN, id); clients.push(client); return client; } };
};

const handshake = (url: string, origin?: string): Promise<number | "open"> => new Promise((resolve) => {
  const socket = new WebSocket(url, origin ? { origin } : {});
  socket.once("open", () => { socket.close(); resolve("open"); });
  socket.once("unexpected-response", (_request, response) => { response.resume(); resolve(response.statusCode!); });
  socket.once("error", () => undefined);
});

test("only clients with the token and an allowed origin connect", async (t) => {
  const { host, connect } = await start(t);
  assert.match(host.url, /^ws:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(await handshake(host.url), 401);
  assert.equal(await handshake(`${host.url}?tkn=wrong-token-of-any-length`), 401);
  assert.equal(await handshake(`${host.url}?tkn=${TOKEN}`, "https://example.com"), 403);
  assert.equal(await handshake(`${host.url}?tkn=${TOKEN}`, "vscode-file://vscode-app"), "open");
  const client = await connect();
  const [agent] = client.root().agents;
  assert.equal(agent?.provider, "example-agent");
  assert.deepEqual(agent?.models.map(({ id }) => id), ["fast", "deep"]);
  const old = await TestClient.open(host.url, TOKEN, "old");
  await assert.rejects(old.client.initialize({ clientId: "old", protocolVersions: ["99.0.0"] }), { code: -32005 });
  await old.close();
  await assert.rejects(client.client.request("moveChat", { channel: chatUri("x"), destination: { kind: "newSession" } } as never), { code: -32601 });
});

test("an unsent session leaves nothing behind; the first prompt creates it with the chosen settings", async (t) => {
  const { backend, folder, connect } = await start(t);
  const client = await connect();
  const config = await client.client.request("resolveSessionConfig", { channel: "ahp-root://" });
  assert.deepEqual(config.values, { approvalMode: "manual" });
  await client.createSession("unsent", folder);
  await client.openSession("unsent");
  await client.client.request("disposeSession", { channel: sessionUri("unsent") });
  assert.deepEqual(backend.calls, []);
  assert.deepEqual(client.notifications, []);

  await client.createSession("sent", folder);
  await client.openSession("sent");
  assert.equal(await client.send(sessionUri("sent"), { type: "session/configChanged", config: { approvalMode: "allow-all", sensitiveEditLocations: [] } }), undefined);
  const { items } = await client.client.completions({ kind: "userMessage" as never, channel: chatUri("sent"), text: "/re", offset: 3 });
  assert.deepEqual(items.map(({ insertText }) => insertText), ["/review ", "/release "]);
  const image = Buffer.from([1, 2, 3]).toString("base64");
  await client.prompt("sent", "turn-1", "Do it", { model: { id: "fast" }, attachments: [
    { type: "resource", label: "notes.txt", uri: pathToFileURL(path.join(folder, "notes.txt")).href, selection: { range: { start: { line: 1, character: 0 }, end: { line: 3, character: 0 } } } },
    { type: "embeddedResource", label: "photo", contentType: "image/png", data: image },
  ] });
  await until(() => backend.prompts.length > 0, "the prompt");
  assert.deepEqual(backend.calls.slice(0, 2), [["create", { id: "sent", folder, approvalMode: "allow-all" }], ["open", "sent"]]);
  assert.equal(backend.prompts[0]?.model, "fast");
  assert.deepEqual(backend.prompts[0]?.attachments, [
    { kind: "file", name: "notes.txt", path: path.join(folder, "notes.txt"), lines: [2, 4] },
    { kind: "data", name: "photo", mediaType: "image/png", data: Buffer.from([1, 2, 3]) },
  ]);
  await until(() => client.notifications.some(({ type, params }) => type === "sessionAdded" && (params.summary as { resource: string }).resource === sessionUri("sent")), "the new session");
  assert.equal(client.chat("sent").activeTurn?.id, "turn-1");
  await until(() => client.session("sent").title === "New task", "the title");
  await until(() => client.session("sent").chats[0]?.title === "New task", "the title of the chat");
  assert.deepEqual(client.chat("sent").changesets, []);
  await assert.rejects(client.createSession("sent", folder), { code: -32003 });
});

test("an offer the host does not know leaves the ordinary delivery", async (t) => {
  const { folder, connect } = await start(t);
  const client = await connect();
  await client.createSession("offered", folder);
  const receive = { maxFrameBytes: 65_536, maxInFlightFrames: 8 };
  const result = await client.client.request("subscribe", { channel: sessionUri("offered"), flowControl: { receive } } as never) as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(result), ["snapshot"]);
});

test("history, streaming, tools, notices and the to-do list form one consistent chat", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder, { unread: true }, [
    { type: "userMessage", id: "old-1", text: "Hello", at: "2026-01-01T09:00:00.000Z", attachments: [{ name: "plan (1).png", mediaType: "image/png", read: async () => Buffer.from("image") }] },
    { type: "reasoning", text: "Thinking" },
    { type: "text", text: "Hi" },
    { type: "turnEnded", outcome: "completed", at: "2026-01-01T09:00:05.000Z" },
  ]));
  const client = await connect();
  const { items } = await client.client.request("listSessions", { channel: "ahp-root://" });
  assert.deepEqual(items.map(({ title, status, modifiedAt }) => [title, status, modifiedAt]), [["Session kept", 1, "2026-01-01T10:00:00.000Z"]]);
  await client.openSession("kept");
  const [old] = client.chat("kept").turns;
  assert.deepEqual(old?.responseParts.map(partText), ["Thinking", "Hi"]);
  assert.equal(old?.duration, 5_000);
  assert.equal(old?.message.model?.id, "deep");
  const attachment = old?.message.attachments?.[0] as { uri: string };
  assert.equal((await client.client.resourceRead({ uri: decodeURIComponent(attachment.uri), encoding: "base64" as never })).data, Buffer.from("image").toString("base64"));

  await client.prompt("kept", "turn-2", "Continue");
  backend.report("kept", { type: "text", text: "One " }, { type: "text", text: "two" },
    { type: "todo", items: [{ text: "Read", status: "running" }, { text: "Write", status: "pending" }] },
    { type: "toolStarted", id: "call-1", name: "shell", title: "Run tests", kind: "command", input: "npm test" },
    { type: "toolEnded", id: "call-1", ok: true, output: "passed" }, { type: "toolEnded", id: "call-1", ok: true, output: "passed" },
    { type: "todo", items: [{ text: "Read", status: "done" }, { text: "Write", status: "running" }] },
    { type: "notice", text: "Context shortened" });
  await until(() => client.parts("kept").length === 4, "the response");
  assert.deepEqual(client.parts("kept").map(partText), ["One two", "todo:running", "shell:completed", "Context shortened"]);
  assert.equal(client.chat("kept").activity, "1/2: Write");
  backend.report("kept", { type: "turnEnded", outcome: "completed" });
  await until(() => client.chat("kept").turns.length === 2, "the end of the turn");
  const [, todo, shell] = client.parts("kept");
  assert.ok(todo?.kind === "toolCall" && todo.toolCall.status === "completed" && shell?.kind === "toolCall");
  assert.deepEqual(todo.toolCall.content, [{ type: "text", text: "[x] Read\n[>] Write" }]);
  assert.deepEqual(JSON.parse(shell.toolCall.status === "completed" ? shell.toolCall.toolInput as string : ""), { command: "npm test" });
  assert.equal(client.chat("kept").activity, undefined);
});

const turnsOf = (numbers: readonly number[], parts = 1): readonly SessionEvent[] => numbers.flatMap((number): SessionEvent[] => [
  { type: "userMessage", id: `turn-${number}`, text: `Question ${number}` },
  ...Array.from({ length: parts }, (_part, index): SessionEvent => index % 2 === 0 ? { type: "text", text: `Answer ${number}` } : { type: "reasoning", text: "Thinking" }),
  { type: "turnEnded", outcome: "completed" },
]);
const range = (from: number, to: number): readonly number[] => Array.from({ length: to - from + 1 }, (_number, index) => from + index);
const ids = (numbers: readonly number[]): readonly string[] => numbers.map((number) => `turn-${number}`);

test("a long chat starts with its last page and loads older turns on request", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => {
    backend.store("long", folder, {}, turnsOf(range(1, 50)));
    backend.store("heavy", folder, {}, [...turnsOf(range(1, 3), 90), ...turnsOf([4], 300)]);
  });
  const shown = (client: TestClient, id = "long") => client.chat(id).turns.map((turn) => turn.id);
  const loadOlder = (client: TestClient, id = "long", cursor = client.chat(id).turnsNextCursor) => client.client.request("fetchTurns", { channel: chatUri(id), ...cursor ? { cursor } : {} });
  const client = await connect("client-1");
  await client.openSession("long");
  assert.deepEqual(shown(client), ids(range(31, 50)));

  await Promise.all([loadOlder(client), loadOlder(client)]);
  assert.deepEqual(shown(client), ids(range(11, 50)));
  const second = await connect("client-2");
  await second.openSession("long");
  assert.deepEqual(shown(second), ids(range(11, 50)));
  await loadOlder(second);
  await until(() => client.chat("long").turnsNextCursor === undefined, "the beginning in both windows");
  for (const { chat } of [client, second].map((each) => ({ chat: each.chat("long") }))) assert.deepEqual(chat.turns.map(({ id }) => id), ids(range(1, 50)));
  await assert.rejects(loadOlder(client, "long", "unknown"), { code: -32602 });
  await assert.rejects(client.client.request("fetchTurns", { channel: sessionUri("long") }), { code: -32602 });

  for (const each of [client, second]) await each.client.unsubscribe(chatUri("long"));
  await client.client.request("ping", { channel: "ahp-root://" });
  await second.client.request("ping", { channel: "ahp-root://" });
  await client.subscribe(chatUri("long"));
  assert.deepEqual(shown(client), ids(range(31, 50)));

  backend.report("long", { type: "reset" }, ...turnsOf(range(1, 25)), ...turnsOf([60]), { type: "ready" });
  await until(() => client.chat("long").turns.at(-1)?.id === "turn-60", "the changed history");
  assert.deepEqual(shown(client), ids([...range(6, 25), 60]));
  await loadOlder(client);
  assert.deepEqual(shown(client), ids([...range(1, 25), 60]));
  assert.equal(client.chat("long").turnsNextCursor, undefined);

  await client.openSession("heavy");
  assert.deepEqual(shown(client, "heavy"), ids([4]));
  await loadOlder(client, "heavy");
  assert.deepEqual(shown(client, "heavy"), ids([2, 3, 4]));
});

test("read markers go to the backend and never change the modification time", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder, { unread: true }));
  const client = await connect();
  await client.openSession("kept");
  assert.equal(client.chat("kept").status & 32, 0);
  assert.equal(await client.send(chatUri("kept"), { type: "chat/isReadChanged", isRead: true }), undefined);
  await until(() => (client.session("kept").status & 32) === 32, "the read session");
  assert.deepEqual(backend.calls.filter(([kind]) => kind === "read").length, 1);
  assert.ok(client.notifications.every(({ params }) => !Object.hasOwn(params.changes as object, "modifiedAt")));
  assert.match((await client.send(chatUri("kept"), { type: "chat/isReadChanged", isRead: false }))!, /cannot be marked/);
  assert.match((await client.send(sessionUri("kept"), { type: "session/isArchivedChanged", isArchived: true }))!, /does not support/);
  assert.match((await client.send(sessionUri("kept"), { type: "vendor/unknownAction" }))!, /does not support/);
});

test("questions are answered, dismissed and closed from elsewhere", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder));
  const [client, other] = [await connect("client-1"), await connect("client-2")];
  await Promise.all([client.openSession("kept"), other.openSession("kept")]);
  await client.prompt("kept", "turn-1", "Ask me");
  const questions = [
    { title: "Color", text: "Which color?", options: [{ label: "Red", description: "Warm" }, { label: "Blue" }], multiple: false, freeText: true },
    { title: "Sizes", text: "Which sizes?", options: [{ label: "S" }, { label: "M" }], multiple: true, freeText: true },
    { title: "Name", text: "Which name?", options: [], multiple: false, freeText: true },
  ];
  backend.report("kept", { type: "questionAsked", id: "ask-1", questions });
  const [request] = await until(() => client.session("kept").inputNeeded, "the open request");
  assert.equal(request?.id, "ask-1");
  assert.equal(client.chat("kept").status & 31, 24);
  const accept = { type: "chat/inputCompleted", requestId: "ask-1", response: "accept" };
  const answer = (value: object) => ({ state: "submitted", value });
  const partial = { "question-1": answer({ kind: "selected", value: "Blue" }), "question-2": answer({ kind: "selected-many", value: ["S", "M"] }) };
  assert.match((await client.send(chatUri("kept"), { ...accept, answers: partial }))!, /Question 3 has no answer/);
  assert.equal(await other.send(chatUri("kept"), { ...accept, answers: { ...partial, "question-3": answer({ kind: "text", value: "Ada" }) } }), undefined);
  assert.deepEqual(backend.calls.at(-1), ["answer", "ask-1", [{ selected: ["Blue"] }, { selected: ["S", "M"] }, { text: "Ada" }]]);
  await until(() => client.session("kept").inputNeeded === undefined, "the closed request");
  assert.match((await client.send(chatUri("kept"), { ...accept, answers: partial }))!, /no longer open/);

  backend.report("kept", { type: "questionAsked", id: "ask-2", questions: [questions[0]!] });
  await until(() => client.session("kept").inputNeeded, "the second question");
  await client.send(chatUri("kept"), { type: "chat/inputCompleted", requestId: "ask-2", response: "cancel" });
  assert.deepEqual(backend.calls.at(-1), ["answer", "ask-2", "dismissed"]);

  backend.report("kept", { type: "questionAsked", id: "ask-3", questions: [questions[0]!] }, { type: "turnEnded", outcome: "cancelled" });
  await until(() => client.chat("kept").activeTurn?.id === "open-question-ask-3", "the question after its turn");
  backend.report("kept", { type: "questionClosed", id: "ask-3" });
  await until(() => client.chat("kept").activeTurn === undefined, "the closed question");
});

test("a tool call waits for the user's decision", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder));
  const client = await connect();
  await client.openSession("kept");
  await client.prompt("kept", "turn-1", "Clean up");
  const ask = (id: string, extra: object = {}): void => backend.report("kept", { type: "toolStarted", id, name: "shell", title: "Delete files", kind: "command", input: "rm -r build" },
    { type: "approvalRequested", toolId: id, text: "Delete the build folder?", ...extra });
  const tool = (id: string) => client.parts("kept").flatMap((part) => part.kind === "toolCall" && part.toolCall.toolCallId === id ? [part.toolCall] : [])[0];
  const decide = (id: string, decision: object) => client.send(chatUri("kept"), { type: "chat/toolCallConfirmed", turnId: "turn-1", toolCallId: id, ...decision });

  ask("call-1", { choices: [{ id: "once", title: "Allow once", allows: true }, { id: "session", title: "Allow for this session", allows: true }, { id: "no", title: "Deny", allows: false }] });
  await until(() => tool("call-1")?.status === "pending-confirmation", "the approval");
  assert.equal(client.session("kept").inputNeeded?.[0]?.kind, "toolConfirmation");
  assert.match((await decide("call-1", { approved: false, reason: "denied", selectedOptionId: "session" }))!, /contradicts/);
  assert.equal(await decide("call-1", { approved: true, confirmed: "user-action", selectedOptionId: "session" }), undefined);
  assert.deepEqual(backend.calls.at(-1), ["decide", "call-1", { allow: true, choice: "session" }]);
  assert.equal(tool("call-1")?.status, "running");
  assert.match((await decide("call-1", { approved: true, confirmed: "user-action" }))!, /does not wait/);

  ask("call-2");
  await until(() => tool("call-2")?.status === "pending-confirmation", "the second approval");
  await decide("call-2", { approved: false, reason: "denied", reasonMessage: "Keep it" });
  assert.deepEqual(backend.calls.at(-1), ["decide", "call-2", { allow: false, reason: "Keep it" }]);
  assert.equal(tool("call-2")?.status, "cancelled");

  ask("call-3");
  backend.report("kept", { type: "approvalClosed", toolId: "call-3", allowed: true }, { type: "toolEnded", id: "call-3", ok: true, output: "" });
  await until(() => tool("call-3")?.status === "completed", "the decision from elsewhere");
  assert.equal(client.session("kept").inputNeeded, undefined);
  assert.equal(await client.send(sessionUri("kept"), { type: "session/configChanged", config: { approvalMode: "allow-all" } }), undefined);
  assert.deepEqual(backend.calls.at(-1), ["mode", "allow-all"]);
  backend.report("kept", { type: "settings", approvalMode: "manual" });
  await until(() => client.session("kept").config?.values.approvalMode === "manual", "the mode changed elsewhere");
});

test("messages during a turn are steered, queued or shown as waiting; cancel ends the turn", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder));
  const client = await connect();
  await client.openSession("kept");
  await client.prompt("kept", "turn-1", "Start");
  assert.match((await client.prompt("kept", "turn-x", "Second"))!, /already running/);
  const message = (text: string) => ({ text, origin: { kind: "user" } });
  await client.send(chatUri("kept"), { type: "chat/pendingMessageSet", kind: "queued", id: "later", message: message("Later") });
  await client.send(chatUri("kept"), { type: "chat/pendingMessageSet", kind: "steering", id: "steer", message: message("Also this") });
  await until(() => backend.prompts.some(({ id }) => id === "steer"), "the steering message");
  assert.match((await client.send(chatUri("kept"), { type: "chat/pendingMessageRemoved", kind: "steering", id: "steer" }))!, /already received/);
  backend.report("kept", { type: "text", text: "First" }, { type: "messageTaken", id: "steer" }, { type: "text", text: "Both" });
  await until(() => client.chat("kept").activeTurn?.id === "steer" && client.parts("kept").length === 1, "the steered turn");
  assert.deepEqual(client.chat("kept").queuedMessages?.map(({ id }) => id), ["later"]);

  backend.report("kept", { type: "userMessage", id: "elsewhere", text: "From another client" }, { type: "turnEnded", outcome: "completed" }, { type: "text", text: "Answer" });
  await until(() => client.chat("kept").activeTurn?.id === "elsewhere", "the message from elsewhere");
  assert.equal(backend.prompts.some(({ text }) => text === "Later"), false);
  backend.report("kept", { type: "turnEnded", outcome: "completed" });
  await until(() => client.chat("kept").activeTurn?.message.text === "Later" && backend.prompts.some(({ text }) => text === "Later"), "the queued message");

  assert.equal(await client.send(chatUri("kept"), { type: "chat/turnCancelled", turnId: client.chat("kept").activeTurn!.id, duration: 1 }), undefined);
  assert.equal(client.chat("kept").turns.at(-1)?.state, "cancelled");
  assert.match((await client.send(chatUri("kept"), { type: "chat/turnCancelled", turnId: "gone", duration: 1 }))!, /not running/);
  backend.report("kept", { type: "turnStarted", text: "Triggered by a timer" }, { type: "turnEnded", outcome: "failed", error: "No credit" });
  const failed = await until(() => client.chat("kept").turns.find(({ message: { text } }) => text === "Triggered by a timer"), "the failed turn");
  assert.equal(failed.message.origin.kind, "systemNotification");
  assert.ok(failed.responseParts.some((part) => part.kind === "error" && part.error.message === "No credit"));
});

test("clients reconnect with the missed actions or with new states", async (t) => {
  const { backend, host, connect } = await start(t, (backend, folder) => backend.store("kept", folder));
  const first = await connect("client-1");
  await first.openSession("kept");
  await first.prompt("kept", "turn-1", "Start");
  backend.report("kept", { type: "text", text: "Before" });
  await until(() => first.parts("kept").length === 1, "the first text");
  await first.close();
  backend.report("kept", { type: "text", text: " and after" });
  const again = await TestClient.open(host.url, TOKEN, "client-1");
  t.after(() => again.close());
  const replay = await again.reconnect(first);
  assert.equal(replay.type, "replay");
  assert.deepEqual(again.parts("kept").map(partText), ["Before and after"]);
  backend.report("kept", { type: "text", text: "!" });
  await until(() => partText(again.parts("kept")[0]!) === "Before and after!", "live text after the replay");

  const stale = await TestClient.open(host.url, TOKEN, "client-1");
  t.after(() => stale.close());
  const result = await stale.client.reconnect({ clientId: "client-1", lastSeenServerSeq: 1, subscriptions: [chatUri("kept"), chatUri("gone")] });
  assert.ok(result.type === "snapshot");
  assert.deepEqual(result.snapshots.map(({ resource }) => resource), [chatUri("kept")]);
  const unknown = await TestClient.open(host.url, TOKEN, "client-9");
  t.after(() => unknown.close());
  await assert.rejects(unknown.client.reconnect({ clientId: "client-9", lastSeenServerSeq: 1, subscriptions: [] }), { code: -32008 });
});

test("a lost backend connection ends the turn with an error and the chat recovers", async (t) => {
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder, {}, [
    { type: "userMessage", id: "old-1", text: "Hello" }, { type: "text", text: "Hi" }, { type: "turnEnded", outcome: "completed" },
  ]));
  const client = await connect();
  await client.openSession("kept");
  await client.prompt("kept", "turn-1", "Go on");
  backend.report("kept", { type: "text", text: "Half" });
  backend.listener!.connectionLost("The connection to the agent was lost.");
  await until(() => client.chat("kept").turns.at(-1)?.state === "error", "the error");
  assert.equal(client.chat("kept").activity, "The connection to the agent was lost.");
  await assert.rejects(client.client.request("listSessions", { channel: "ahp-root://" }), /connection to the agent was lost/);
  backend.failure = "Not connected";
  await client.prompt("kept", "turn-2", "Hello?");
  await until(() => client.chat("kept").turns.at(-1)?.id === "turn-2", "the failed prompt");
  assert.equal(client.chat("kept").activity, "The connection to the agent was lost.");

  backend.failure = undefined;
  backend.listener!.connectionRestored();
  backend.report("kept", { type: "reset" }, ...backend.history.get("kept")!, { type: "userMessage", id: "turn-1", text: "Go on" }, { type: "text", text: "Half done" }, { type: "ready" });
  await until(() => client.chat("kept").activeTurn?.id === "turn-1", "the resumed turn");
  assert.deepEqual(client.parts("kept").map(partText), ["Half done"]);
  assert.deepEqual(client.chat("kept").turns.map(({ id }) => id), ["old-1"]);
  assert.equal(client.chat("kept").activity, undefined);
  backend.report("kept", { type: "text", text: "!" }, { type: "turnEnded", outcome: "completed" });
  await until(() => client.chat("kept").turns.length === 2, "the end");

  backend.stored.delete("kept");
  backend.listener!.sessionsChanged();
  await until(() => client.notifications.some(({ type }) => type === "sessionRemoved"), "the removed session");
  await assert.rejects(client.subscribe(chatUri("kept")), { code: -32001 });
});

test("a prompt on its way stays behind what the backend reports from elsewhere", async (t) => {
  const finished = (id: string, text: string): SessionEvent[] => [{ type: "userMessage", id, text }, { type: "text", text: `Answer to ${text}` }, { type: "turnEnded", outcome: "completed" }];
  const { backend, connect } = await start(t, (backend, folder) => backend.store("kept", folder, {}, finished("old-1", "Hello")));
  const client = await connect();
  await client.openSession("kept");
  const sent = Promise.withResolvers<void>();
  backend.sending = sent.promise;
  await client.prompt("kept", "turn-1", "Go on");
  await until(() => backend.prompts.length === 1, "the prompt");
  backend.report("kept", { type: "reset" }, ...finished("old-1", "Hello"), ...finished("elsewhere", "From another place"), { type: "ready" });
  await until(() => client.chat("kept").turns.length === 2, "the turn from elsewhere");
  assert.deepEqual([client.chat("kept").turns.map(({ id }) => id), client.chat("kept").activeTurn?.id], [["old-1", "elsewhere"], "turn-1"]);
  sent.resolve();
  backend.report("kept", { type: "text", text: "Done" }, { type: "turnEnded", outcome: "completed" });
  await until(() => client.chat("kept").turns.length === 3, "the end");
  assert.deepEqual(client.chat("kept").turns.at(-1)?.responseParts.map(partText), ["Done"]);
});

for (const repository of [true, false]) test(`file changes of commands appear ${repository ? "in a Git repository" : "without a repository"}`, async (t) => {
  const { backend, folder, connect } = await start(t, (backend, folder) => {
    writeFileSync(path.join(folder, "old.txt"), "one\ntwo\n");
    writeFileSync(path.join(folder, "gone.txt"), "bye\n");
    writeFileSync(path.join(folder, ".gitignore"), "ignored.txt\n");
    if (repository) {
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Example", "-c", "user.email=user@example.com", ...args], { cwd: folder, stdio: "ignore" });
      git("init");
      git("add", ".");
      git("commit", "-m", "Start");
      writeFileSync(path.join(folder, "earlier.txt"), "edited before the session\n");
    }
    backend.store("unrelated", folder);
  });
  const client = await connect();
  await client.createSession("work", folder);
  await client.openSession("work");
  await client.prompt("work", "turn-1", "Change files");
  await until(() => backend.prompts.length === 1, "the prompt");
  backend.report("work", { type: "toolStarted", id: "call-1", name: "shell", title: "Change", kind: "command", input: "./change" });
  writeFileSync(path.join(folder, "old.txt"), "one\nTWO\nthree\n");
  writeFileSync(path.join(folder, "new file.txt"), "new\n");
  writeFileSync(path.join(folder, "ignored.txt"), "noise\n");
  unlinkSync(path.join(folder, "gone.txt"));
  await client.subscribe(`${sessionUri("work")}/changeset/session`);
  backend.report("work", { type: "toolEnded", id: "call-1", ok: true, output: "" }, { type: "turnEnded", outcome: "completed" });
  await until(() => client.changes("work").files.length === 3, "the changed files");
  assert.deepEqual(client.changes("work").files.map(({ id, edit }) => [id, Boolean(edit.before), Boolean(edit.after), edit.diff]), [
    ["gone.txt", true, false, { added: 0, removed: 1 }], ["new file.txt", false, true, { added: 1, removed: 0 }], ["old.txt", true, true, { added: 2, removed: 1 }],
  ]);
  const { edit } = client.changes("work").files[2]!;
  assert.equal(edit.after?.uri, pathToFileURL(path.join(folder, "old.txt")).href);
  assert.equal((await client.client.resourceRead({ uri: edit.before!.content.uri })).data, "one\ntwo\n");
  assert.equal((await client.client.resourceRead({ uri: edit.after!.content.uri })).data, "one\nTWO\nthree\n");
  assert.deepEqual(client.session("work").changesets?.map(({ changeKind }) => changeKind), repository ? ["session", "uncommitted"] : ["session"]);
  await until(() => client.session("work").chats[0]?.changes?.files === 3, "the totals");
  if (!repository) return;
  await client.subscribe(`${sessionUri("work")}/changeset/uncommitted`);
  assert.deepEqual(client.changes("work", "uncommitted").files.map(({ id }) => id), ["earlier.txt", "gone.txt", "new file.txt", "old.txt"]);
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: folder, encoding: "utf8" }).trim().split("\n").length, 4);
});

test("a session that was still opening when the connection broke shows it and opens afterwards", async (t) => {
  const { backend, folder, connect } = await start(t);
  const client = await connect();
  await client.createSession("early", folder);
  await client.openSession("early");
  const opening = Promise.withResolvers<void>();
  backend.opening = opening.promise;
  await client.prompt("early", "turn-1", "Start");
  await until(() => backend.calls.some(([kind]) => kind === "open"), "the opening");
  backend.listener!.connectionLost("The connection to the agent was lost.");
  opening.reject(new Error("Not connected"));
  await until(() => client.chat("early").activity === "The connection to the agent was lost.", "the reason");
  assert.equal(client.chat("early").turns.at(-1)?.state, "error");
  assert.match((await client.prompt("early", "turn-2", "Hello?"))!, /connection to the agent was lost/);
  backend.opening = undefined;
  backend.listener!.connectionRestored();
  await until(() => backend.isOpen("early") && client.chat("early").activity === undefined, "the open session");
  await client.prompt("early", "turn-3", "Again");
  await until(() => backend.prompts.length === 1, "the prompt");
});

test("files are readable and writable only inside session folders", async (t) => {
  const { folder, connect } = await start(t, (backend, folder) => backend.store("kept", folder));
  const client = await connect();
  const uri = (...names: string[]) => pathToFileURL(path.join(folder, ...names)).href;
  const base64 = "base64" as never;
  await client.client.resourceMkdir({ uri: uri("docs") });
  const { channel } = await client.client.createResourceWatch({ uri: uri(), recursive: true, excludes: { items: ["**/*.log"] } });
  await client.subscribe(channel);
  await client.client.resourceWrite({ uri: uri("docs", "a.txt"), data: "Grüße", encoding: "utf-8" as never });
  await client.client.resourceWrite({ uri: uri("docs", "a.log"), data: "", encoding: "utf-8" as never });
  assert.equal((await client.client.resourceRead({ uri: uri("docs", "a.txt") })).data, "Grüße");
  await until(() => client.envelopes.some(({ channel: from, action }) => from === channel && "changes" in action && JSON.stringify(action.changes).includes("a.txt")), "the watched change");
  assert.ok(!JSON.stringify(client.envelopes).includes("a.log"));
  await assert.rejects(client.client.resourceWrite({ uri: uri("docs", "a.txt"), data: "", encoding: base64, createOnly: true }), { code: -32010 });
  assert.deepEqual((await client.client.resourceList({ uri: uri() })).entries, [{ name: "docs", type: "directory" }]);
  await client.client.resourceMove({ source: uri("docs", "a.txt"), destination: uri("b.txt") });
  await client.client.resourceCopy({ source: uri("b.txt"), destination: uri("c.txt") });
  await client.client.resourceDelete({ uri: uri("docs"), recursive: true });
  assert.equal((await client.client.resourceResolve({ uri: uri("c.txt") })).type, "file");
  await assert.rejects(client.client.resourceResolve({ uri: uri("docs") }), { code: -32008 });
  const outside = pathToFileURL(path.join(path.dirname(folder), "secret.txt")).href;
  writeFileSync(new URL(outside), "secret");
  assert.ok((await client.client.resourceList({ uri: pathToFileURL(path.dirname(folder)).href })).entries.some(({ name }) => name === "secret.txt"));
  await assert.rejects(client.client.resourceRead({ uri: outside }), { code: -32009 });
  await assert.rejects(client.client.resourceRead({ uri: `${uri()}/../secret.txt` }), { code: -32009 });
  await assert.rejects(client.client.resourceDelete({ uri: uri(), recursive: true }), { code: -32009 });
});

test("a terminal runs the user's shell in the folder, survives a reconnect and reports its end", { skip: process.platform === "win32" }, async (t) => {
  const { host, folder, connect } = await start(t);
  const client = await connect();
  const channel = "ahp-terminal:/one";
  const output = (of: TestClient): string => (of.states.get(channel) as TerminalState).content.map((part) => part.type === "command" ? part.output : part.value).join("");
  const request = { channel, claim: { kind: "client" as never, clientId: client.id }, cols: 100, rows: 30 };
  await assert.rejects(client.client.request("createTerminal", { ...request, cwd: pathToFileURL(path.join(folder, "missing")).href }), { code: -32602 });
  await client.client.request("createTerminal", { ...request, cwd: pathToFileURL(folder).href });
  await client.subscribe(channel);
  assert.equal(await client.send(channel, { type: "terminal/input", data: "echo \"in $(pwd) $((40+2))\"; stty size\r" }), undefined);
  await until(() => output(client).includes(`in ${folder} 42`) && output(client).includes("30 100"), "the output of the command");
  assert.match(String(await client.send(channel, { type: "terminal/resized", cols: 0, rows: 5 })), /size/);
  assert.equal(await client.send(channel, { type: "terminal/resized", cols: 90, rows: 20 }), undefined);

  await client.close();
  const watcher = await connect("client-2");
  await watcher.subscribe(channel);
  await watcher.send(channel, { type: "terminal/input", data: "stty size; echo 'grün'\r" });
  await until(() => output(watcher).includes("20 90") && /\ngrün/.test(output(watcher)), "the output after the resize");
  const again = await TestClient.open(host.url, TOKEN, client.id);
  t.after(() => again.close());
  assert.equal((await again.reconnect(client)).type, "snapshot");
  assert.equal(output(again), output(watcher));

  await watcher.send(channel, { type: "terminal/input", data: "exit 3\r" });
  await until(() => watcher.root().terminals?.[0]?.lifecycle.status === "exited", "the end of the shell");
  assert.deepEqual((watcher.states.get(channel) as TerminalState).lifecycle, { status: "exited", exitCode: 3 });
  await watcher.client.request("disposeTerminal", { channel });
  await until(() => watcher.root().terminals?.length === 0, "the empty list");
});
