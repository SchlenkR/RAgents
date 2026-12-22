import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fauxAssistantMessage, fauxThinking, fauxToolCall } from "@ragents/ai";
import type { RpcClient } from "@ragents/rpc-client";
import { chatUri, partText, sessionUri, TestClient, until } from "../../../packages/ragents-ahp/tests/client.ts";
import { runContracts } from "../../../packages/ragents/src/http/contracts.ts";
import { startAgentHost } from "../../../packages/ragents-ahp/src/index.ts";
import { askContracts } from "../../../plugins/ragents.ask/contract.ts";
import { mcpContracts } from "../../../plugins/ragents.mcp/contract.ts";
import { WORKSPACE_BINDING_OPTION_ID } from "../../../plugins/ragents.workspace/contract.ts";
import { hostClient } from "../../../scripts/agent/host.ts";
import { RunBackend } from "../../../scripts/ahp/backend.ts";
import { openQuestionOf } from "../../../scripts/ahp/questions.ts";
import { connectEditorHost } from "../../../scripts/editor/editor-host.ts";
import { EditorWorkspaces } from "../../../scripts/editor/workspaces.ts";
import { coreContracts } from "../src/api/contracts.ts";
import { directory, editorHost, root } from "./fixtures/editor-host.ts";

type Host = Awaited<ReturnType<typeof editorHost>>;

const USER_TOKEN = "test-user-token";

/** The command as a user starts it; ready resolves with its one line on stdout. */
const startCommand = (t: TestContext, host: Host, options: { token?: string; address?: string; data?: string; checkout?: boolean; args?: readonly string[]; clientToken?: string } = {}) => {
  const entry = options.checkout ? ["--import", "tsx", "../../scripts/agent/agent-cli.ts", "ahp"] : ["../../scripts/package/ragents.mjs", "ahp"];
  const child = spawn(process.execPath, [...entry, "--profile", host.profile, "--data-dir", path.join(directory, options.data ?? "client"), ...options.args ?? []], {
    cwd: path.join(root, "apps/server"), stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PORT: "4710", RAGENTS_URL: options.address ?? host.url, RAGENTS_TOKEN: options.token ?? USER_TOKEN, RAGENTS_AHP_TOKEN: options.clientToken ?? "" },
  });
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk: Buffer) => { output.stdout += chunk.toString(); });
  child.stderr.on("data", (chunk: Buffer) => { output.stderr += chunk.toString(); });
  const exited = once(child, "exit").then(([code]) => code as number | null);
  const stop = async (): Promise<number | null> => {
    if (child.exitCode === null) child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 10_000);
    try { return await exited; } finally { clearTimeout(force); }
  };
  t.after(stop);
  const ready = async (): Promise<{ url: string; token: string }> => {
    await until(() => output.stdout.includes("\n") || child.exitCode !== null, `the address\n${output.stderr}`, 60_000);
    assert.equal(child.exitCode, null, output.stderr);
    assert.equal(output.stdout.trim().split("\n").length, 1);
    return JSON.parse(output.stdout) as { url: string; token: string };
  };
  return { output, exited, stop, ready };
};

const connect = async (t: TestContext, { url, token }: { url: string; token: string }, id = "client-1"): Promise<TestClient> => {
  const client = await TestClient.connect(url, token, id);
  t.after(() => client.close());
  return client;
};

const callServer = (t: TestContext, host: Host, token = USER_TOKEN) => {
  const before = process.env.RAGENTS_TOKEN;
  process.env.RAGENTS_TOKEN = token;
  const rpc = hostClient(host.url);
  t.after(() => { rpc.close(); if (before === undefined) delete process.env.RAGENTS_TOKEN; else process.env.RAGENTS_TOKEN = before; });
  return rpc;
};

const startElsewhere = async (rpc: ReturnType<typeof hostClient>, runId: string, folder: string, text: string): Promise<void> => {
  await rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_BINDING_OPTION_ID, value: { machine: "server", folder: { path: folder } } });
  await rpc.call(coreContracts.chat.send, { runId, text });
};

const listed = async (client: TestClient, id?: string) => (await client.client.request("listSessions", { channel: "ahp-root://" })).items.filter(({ resource }) => !id || resource === sessionUri(id));
const runOf = async (rpc: ReturnType<typeof hostClient>, id: string) => (await rpc.call(coreContracts.runs.list, {})).find((run) => run.id === id);
const texts = (client: TestClient, id: string): string => client.chat(id).turns.flatMap(({ message, responseParts }) => [message.text, ...responseParts.map(partText)]).join("\n");
const colors = { question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] };
const sizes = { question: "Which sizes?", header: "Sizes", multiSelect: true, options: [{ label: "S", description: "" }, { label: "M", description: "" }] };
const ask = (id: string, ...questions: object[]) => fauxAssistantMessage(fauxToolCall("ask_user", { questions }, { id }), { stopReason: "toolUse" });

test("ragents ahp runs a new session with tools, to-dos, changes, a skill, and cancel, and shows its history after a restart", { timeout: 120_000 }, async (t) => {
  const host = await editorHost(t);
  const folder = path.join(directory, "repository");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "old.txt"), "before\n");
  for (const args of [["init"], ["add", "."], ["-c", "user.name=Example", "-c", "user.email=user@example.com", "commit", "-m", "Start"]]) execFileSync("git", args, { cwd: folder, stdio: "ignore" });
  const rpc = callServer(t, host);
  const command = startCommand(t, host);
  const endpoint = await command.ready();
  const record = path.join(directory, "client", "ahp", "endpoint.json");
  assert.equal((await stat(record)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(record, "utf8")), { port: Number(new URL(endpoint.url).port), token: endpoint.token });

  const client = await connect(t, endpoint);
  assert.deepEqual(client.root().agents[0]?.models.map(({ id }) => id), ["editor-fast", "editor-deep"]);
  await client.createSession("unsent", folder);
  await client.openSession("unsent");
  await client.client.request("disposeSession", { channel: sessionUri("unsent") });
  assert.equal(await runOf(rpc, "unsent"), undefined);

  await client.createSession("work", folder);
  await client.openSession("work");
  const { items } = await client.client.completions({ kind: "userMessage" as never, channel: chatUri("work"), text: "/", offset: 1 });
  assert.deepEqual(items.map(({ insertText }) => insertText), ["/test.product.review "]);
  host.faux.setResponses([
    (context, _options, _state, model) => {
      assert.equal(model.id, "editor-deep");
      assert.match(JSON.stringify(context.messages), /Create output.*Resource.*Embedded context/s);
      return fauxAssistantMessage([fauxThinking("Checking tools."), fauxToolCall("write", { file_path: "result.txt", content: "Created\n" }, { id: "file-call" }),
        fauxToolCall("bash", { command: "echo after > old.txt", description: "Change a file" }, { id: "shell-call" }),
        fauxToolCall("todo_write", { todos: [{ content: "Create", status: "completed", activeForm: "Creating" }, { content: "Check", status: "in_progress", activeForm: "Checking" }] }, { id: "todo-1" })], { stopReason: "toolUse" });
    },
    fauxAssistantMessage(fauxToolCall("todo_write", { todos: [{ content: "Create", status: "completed", activeForm: "Creating" }, { content: "Check", status: "completed", activeForm: "Checking" }] }, { id: "todo-2" }), { stopReason: "toolUse" }),
    fauxAssistantMessage("The task is complete."),
  ]);
  await client.prompt("work", "turn-1", "Create output.", { model: { id: "editor-deep" }, attachments: [{ type: "simple", label: "Notes", modelRepresentation: "Embedded context" }] });
  const first = await until(() => client.chat("work").turns[0], "the first turn");
  assert.equal(first.state, "complete", JSON.stringify(first));
  assert.equal(first.id, "turn-1");
  assert.equal(client.chat("work").turns.length, 1);
  assert.deepEqual(first.responseParts.map(partText).filter((text) => !text.startsWith("Workspace")).sort(), ["Checking tools.", "The task is complete.", "bash:completed", "todo:completed", "write:completed"].sort());
  const tool = (name: string) => first.responseParts.flatMap((part) => part.kind === "toolCall" && part.toolCall.toolName === name ? [part.toolCall] : [])[0]!;
  assert.match(JSON.stringify(tool("todo")), /\[x\] Create\\n\[x\] Check/);
  assert.match(JSON.stringify(tool("bash")), /echo after > old\.txt/);
  assert.match(tool("write").displayName, /write result\.txt/i);
  assert.equal(await readFile(path.join(folder, "result.txt"), "utf8"), "Created\n");
  await client.subscribe(`${sessionUri("work")}/changeset/session`);
  await until(() => client.changes("work").files.length === 2, "the changed files");
  assert.deepEqual(client.changes("work").files.map(({ id }) => id), ["old.txt", "result.txt"]);
  const [session] = await listed(client, "work");
  assert.equal((session!.status as number) & 31, 1);
  assert.equal((await runOf(rpc, "work"))?.title, session?.title);

  host.faux.setResponses([(context) => {
    assert.match(JSON.stringify(context.messages.at(-1)), /Focus on tests.*preloaded_skill name=\\"review\\"/s);
    return fauxAssistantMessage("Reviewed.");
  }]);
  await client.prompt("work", "turn-2", "/test.product.review Focus on tests.");
  await until(() => client.chat("work").turns.length === 2, "the skill turn");
  assert.equal(client.chat("work").turns[1]?.message.text, "/test.product.review Focus on tests.");

  host.faux.setResponses([fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 30", description: "Wait" }, { id: "wait-call" }), { stopReason: "toolUse" })]);
  await client.prompt("work", "turn-3", "Wait.");
  await until(() => client.parts("work").some((part) => partText(part) === "bash:running"), "the waiting command");
  assert.equal(client.session("work").chats[0]!.status & 31, 8);
  assert.equal(await client.send(chatUri("work"), { type: "chat/turnCancelled", turnId: "turn-3", duration: 1 }), undefined);
  assert.equal(client.chat("work").turns[2]?.state, "cancelled");
  assert.equal(await command.stop(), 0);

  const again = startCommand(t, host, { checkout: true });
  assert.deepEqual(await again.ready(), endpoint);
  const reopened = await connect(t, endpoint);
  await reopened.openSession("work");
  assert.match(texts(reopened, "work"), /Create output.*Checking tools.*The task is complete.*Focus on tests.*Reviewed\..*Wait\./s);
  assert.deepEqual(reopened.chat("work").turns.map(({ state }) => state), ["complete", "complete", "cancelled"]);
  await reopened.client.request("disposeSession", { channel: sessionUri("work") });
  assert.equal(await runOf(rpc, "work"), undefined);
});

test("questions are answered in the Agents window, dismissed, and closed by an answer or a message elsewhere", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const client = await connect(t, await startCommand(t, host).ready());
  const rpc = callServer(t, host);
  await client.createSession("ask", host.folder);
  await client.openSession("ask");
  const open = async (what: string) => (await until(() => client.session("ask").inputNeeded, what))[0]!.id;
  const submitted = (value: object) => ({ state: "submitted", value });
  host.faux.setResponses([ask("ask-1", colors, sizes), (context) => {
    assert.match(JSON.stringify(context.messages.at(-1)), /Blue.*S, M|Blue.*S.*M/s);
    return ask("ask-2", colors);
  }, (context) => { assert.match(JSON.stringify(context.messages.at(-1)), /[Dd]ismissed/); return ask("ask-3", colors); },
  (context) => { assert.match(JSON.stringify(context.messages.at(-1)), /Green/); return ask("ask-4", colors); },
  (context) => { assert.match(JSON.stringify(context.messages.at(-1)), /Something else/); return ask("ask-5", colors); }]);
  await client.prompt("ask", "turn-1", "Ask me.");
  const first = await open("the first question");
  assert.equal(client.chat("ask").activeTurn?.id, "turn-1");
  await client.send(chatUri("ask"), { type: "chat/inputCompleted", requestId: first, response: "accept", answers: {
    "question-1": submitted({ kind: "selected", value: "Blue" }), "question-2": submitted({ kind: "selected-many", value: ["S", "M"] }) } });
  const next = (known: string, what: string) => until(() => client.session("ask").inputNeeded?.find(({ id }) => id !== known)?.id, what);
  const second = await next(first, "the second question");
  await client.send(chatUri("ask"), { type: "chat/inputCompleted", requestId: second, response: "cancel" });
  const third = await next(second, "the third question");
  await rpc.call(askContracts.answer, { runId: "ask", actionId: third, answers: [{ text: "Green" }] });
  const fourth = await next(third, "the fourth question");
  assert.equal(client.chat("ask").turns.length, 0);
  assert.match(JSON.stringify(client.parts("ask")), /Green/);
  await rpc.call(coreContracts.chat.send, { runId: "ask", text: "Something else." });
  await next(fourth, "the fifth question");
  assert.deepEqual([...client.chat("ask").turns, client.chat("ask").activeTurn].map((turn) => turn?.message.text), ["Ask me.", "Something else."]);
  assert.equal(await client.send(chatUri("ask"), { type: "chat/turnCancelled", turnId: client.chat("ask").activeTurn!.id, duration: 1 }), undefined);
  assert.equal(client.session("ask").inputNeeded, undefined);
  assert.equal(client.chat("ask").activeTurn, undefined);
  assert.equal((await runOf(rpc, "ask"))?.state, "idle");
});

test("runs from elsewhere appear live for every client, with their history, state, and read marker", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const rpc = callServer(t, host);
  host.faux.setResponses([fauxAssistantMessage("First answer.")]);
  await startElsewhere(rpc, "browser-run", host.folder, "Started in the browser");
  await rpc.call(coreContracts.chat.send, { runId: "fresh-run", text: "Without a folder" });
  const endpoint = await startCommand(t, host, { clientToken: "chosen-by-the-starting-program" }).ready();
  assert.equal(endpoint.token, "chosen-by-the-starting-program");
  const [client, other] = [await connect(t, endpoint), await connect(t, endpoint, "client-2")];
  assert.deepEqual(await listed(client, "fresh-run"), []);
  const before = await listed(client, "browser-run");
  assert.deepEqual(before.map(({ resource, status, workingDirectories }) => [resource, (status as number) & 32, workingDirectories]), [[sessionUri("browser-run"), 0, [`file://${host.folder}`]]]);
  await Promise.all([client.openSession("browser-run"), other.openSession("browser-run")]);
  assert.match(texts(client, "browser-run"), /Started in the browser\n.*First answer\./s);
  assert.equal(await client.send(chatUri("browser-run"), { type: "chat/isReadChanged", isRead: true }), undefined);
  const run = await runOf(rpc, "browser-run");
  assert.equal(run?.seenRevision, run?.revision);
  assert.equal(new Date(run!.updatedAt).toISOString(), before[0]!.modifiedAt);

  host.faux.setResponses([ask("elsewhere", colors), fauxAssistantMessage("Second answer.")]);
  await rpc.call(coreContracts.chat.send, { runId: "browser-run", text: "Again from the browser" });
  for (const each of [client, other]) {
    await until(() => each.chat("browser-run").activeTurn?.message.text === "Again from the browser" && each.session("browser-run").inputNeeded, "the turn from elsewhere");
    await until(() => each.notifications.some(({ type, params }) => type === "sessionSummaryChanged" && (((params.changes as { status?: number }).status ?? 0) & 31) === 24), "the waiting state");
  }
  const [question] = (await rpc.call(runContracts.view, { runId: "browser-run" }))!.actions.filter(({ status }) => status === "pending");
  await rpc.call(askContracts.answer, { runId: "browser-run", actionId: question!.id, answers: [{ selected: ["Red"] }] });
  await until(() => other.chat("browser-run").turns.length === 2, "the end of the turn");
  assert.match(texts(other, "browser-run"), /Second answer\./);

  host.faux.setResponses([fauxAssistantMessage("Third answer.")]);
  await startElsewhere(rpc, "later-run", host.folder, "Started later");
  await until(() => client.notifications.some(({ type, params }) => type === "sessionAdded" && (params.summary as { resource: string }).resource === sessionUri("later-run")), "the new run");
  await rpc.call(coreContracts.runs.delete, { runId: "later-run" });
  await until(() => client.notifications.some(({ type, params }) => type === "sessionRemoved" && params.session === sessionUri("later-run")), "the deleted run");
});

test("a user sees only accessible runs and no reasoning or tool details without the right to them", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const rpc = callServer(t, host);
  const secret = () => [fauxAssistantMessage([fauxThinking("Secret thought."), fauxToolCall("write", { file_path: "limited.txt", content: "Secret content" }, { id: "limited-call" })], { stopReason: "toolUse" }), fauxAssistantMessage("Visible answer.")];
  host.faux.setResponses(secret());
  await startElsewhere(rpc, "limited", host.folder, "Write.");
  await until(() => host.provider.runOwner("limited"), "the run");
  await rpc.call(coreContracts.runs.share, { runId: "limited", sharing: { everyone: null, users: [{ userId: "carol", access: "write" }] } });
  const client = await connect(t, await startCommand(t, host, { token: "fixture-limited-user-token" }).ready());
  assert.deepEqual(client.root().agents[0]?.models, []);
  await client.openSession("limited");
  await until(() => client.chat("limited").turns.length === 1, "the first turn");
  host.faux.setResponses(secret());
  await client.prompt("limited", "turn-2", "Again.");
  await until(() => client.chat("limited").turns.length === 2, "the second turn");
  assert.match(texts(client, "limited"), /Write\..*tool:completed.*Visible answer\..*Again\..*tool:completed.*Visible answer\./s);
  assert.doesNotMatch(JSON.stringify([client.chat("limited"), client.envelopes]), /Secret|limited\.txt/);
  const other = await connect(t, await startCommand(t, host, { token: "fixture-other-user-token", data: "other-client" }).ready());
  assert.deepEqual(await listed(other, "limited"), []);
  await assert.rejects(other.openSession("limited"), { code: -32001 });
});

test("a lost server is shown as an error and the chat goes on after the reconnect", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const command = startCommand(t, host);
  const client = await connect(t, await command.ready());
  await client.createSession("lost", host.folder);
  await client.openSession("lost");
  const answer = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  host.faux.setResponses([async () => { asked.resolve(); await answer.promise; return fauxAssistantMessage("Answered meanwhile."); }]);
  await client.prompt("lost", "turn-1", "Take your time.");
  await asked.promise;
  await host.disconnect();
  await until(() => client.chat("lost").turns.at(-1)?.state === "error", "the error");
  await until(() => /connection to RAgents was lost/.test(client.chat("lost").activity ?? ""), "the reason");
  await assert.rejects(listed(client), /connection to RAgents was lost/);
  await client.prompt("lost", "turn-2", "Are you there?");
  await until(() => client.chat("lost").turns.at(-1)?.id === "turn-2", "the refused prompt");
  assert.match(JSON.stringify(client.chat("lost").turns.at(-1)), /No RAgents server responds/);
  answer.resolve();
  await host.listen();
  await until(() => client.chat("lost").turns.some(({ id, state }) => id === "turn-1" && state === "complete"), `the recovered turn ${JSON.stringify(client.chat("lost"))}`).catch((cause) => { console.error(command.output.stderr); throw cause; });
  assert.match(texts(client, "lost"), /Answered meanwhile\./);
  assert.equal(client.chat("lost").activity, undefined);
  host.faux.setResponses([fauxAssistantMessage("Back again.")]);
  await client.prompt("lost", "turn-3", "Go on.");
  await until(() => client.chat("lost").turns.at(-1)?.id === "turn-3", "the next turn");
  assert.match(texts(client, "lost"), /Back again\./);
});

test("on another machine's server the local folder is offered as a workstation", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const rpc = callServer(t, host);
  const previous = process.env.RAGENTS_URL;
  process.env.RAGENTS_URL = host.url;
  t.after(() => { if (previous === undefined) delete process.env.RAGENTS_URL; else process.env.RAGENTS_URL = previous; });
  const local = await connectEditorHost("ahp", host.profile, []);
  const backend = new RunBackend({ ...local, workspaces: new EditorWorkspaces("ahp", local.address, true, path.join(directory, "remote-data")) });
  const server = await startAgentHost({ backend, dataDirectory: path.join(directory, "remote-data"), port: 0, token: "remote-connection-token" });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => closing ??= (async () => { await server.close(); await backend.close(); })();
  t.after(close);
  const client = await connect(t, { url: server.url, token: "remote-connection-token" });
  const folder = path.join(directory, "local-project");
  await mkdir(folder, { recursive: true });
  await client.createSession("remote", folder);
  await client.openSession("remote");
  host.faux.setResponses([fauxAssistantMessage(fauxToolCall("write", { file_path: "remote.txt", content: "Written here" }, { id: "remote-write" }), { stopReason: "toolUse" }), fauxAssistantMessage("Done.")]);
  await client.prompt("remote", "turn-1", "Write a file.");
  await until(() => client.chat("remote").turns[0]?.state === "complete", "the turn");
  assert.equal(await readFile(path.join(folder, "remote.txt"), "utf8"), "Written here");
  const { binding } = (await runOf(rpc, "remote"))!.metadata!["ragents.workspace"] as { binding: { machine: { client: string } } };
  assert.match(binding.machine.client, /^ahp-/);
  assert.deepEqual((await listed(client)).map(({ resource }) => resource), [sessionUri("remote")]);
  await rpc.call(mcpContracts.closeConnections, { runId: "remote" });
  await close();
});

test("access requests and stopped calls are questions; other actions are none", async () => {
  const calls: unknown[] = [];
  const rpc = { call: async (_contract: unknown, input: unknown) => { calls.push(input); return null; } } as unknown as RpcClient;
  const action = (payload: unknown, owner = "ragents.workspace") => openQuestionOf({ kind: "action", actionId: "action-1", owner, text: "Request", payload });
  const file = action({ kind: "access-request", path: "/home/user/notes.txt", access: "read", reason: "It holds the plan.", file: true })!;
  assert.match(file.questions[0]!.text, /read \/home\/user\/notes\.txt\? It holds the plan\./);
  assert.deepEqual(file.questions[0]!.options.map(({ label }) => label), ["Allow", "Allow the folder", "Deny"]);
  await file.answer(rpc, "run-1", [{ selected: ["Allow the folder"] }]);
  const call = action({ kind: "stopped-call", tool: "bash", call: [{ name: "command", text: "npm publish" }], cause: "not-asked-for", fingerprint: "print" })!;
  assert.match(call.questions[0]!.text, /bash once\?\ncommand: npm publish/);
  await call.answer(rpc, "run-1", "dismissed");
  await assert.rejects(call.answer(rpc, "run-1", [{ text: "Maybe" }]));
  assert.deepEqual(calls, [{ runId: "run-1", actionId: "action-1", decision: "allow-folder" }, { runId: "run-1", actionId: "action-1", decision: "deny" }]);
  assert.deepEqual(file.answersOf({ decision: "allow-folder" }), [{ selected: ["Allow the folder"] }]);
  assert.equal(action({ anything: true }, "example.plugin"), undefined);
});

test("ragents ahp names what prevents its start", { timeout: 60_000 }, async (t) => {
  const host = await editorHost(t);
  const fails = async (options: Parameters<typeof startCommand>[2], reason: RegExp): Promise<void> => {
    const command = startCommand(t, host, options);
    assert.equal(await command.exited, 1);
    assert.match(command.output.stderr, reason);
    assert.equal(command.output.stdout, "");
  };
  const running = await startCommand(t, host, { data: "first" }).ready();
  await Promise.all([
    fails({ data: "errors-1", token: "" }, /RAGENTS_TOKEN/),
    fails({ data: "errors-2", address: `${host.url}/missing-host` }, /No RAgents server responds.*RAGENTS_URL/),
    fails({ data: "errors-3", args: ["--port", "many"] }, /--port needs a port number/),
    fails({ data: "errors-4", args: ["--port", new URL(running.url).port] }, /EADDRINUSE|already in use/),
    fails({ data: "errors-5", clientToken: "short" }, /at least 16 characters/),
  ]);
});
