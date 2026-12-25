import { modelProviderEnvironment } from "./fixtures/profile-composition/profiles.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, type TestContext } from "node:test";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, type Context, type FauxResponseStep } from "@ragents/ai";
import { createAccessContext, type PluginRegistration } from "@ragents/engine";
import { RpcError } from "@ragents/rpc-client";
import { askContracts } from "../../../plugins/ragents.ask/contract.ts";
import {
  WORKSPACE_ACCESS_OPTION_ID,
  WORKSPACE_ALLOWED_CALLS_STATE_ID,
  WORKSPACE_BINDING_OPTION_ID,
  WORKSPACE_GRANTS_STATE_ID,
  WORKSPACE_METADATA_ID,
  workspaceContracts,
  type WorkspaceSessionMetadata,
} from "../../../plugins/ragents.workspace/contract.ts";
import { workspaceClientTransport } from "../../../plugins/ragents.workspace/client/transport.ts";
import { WorkspaceClient } from "../../../plugins/ragents.workspace/client/workspace-client.ts";
import type { RunChatEvent } from "../src/chat-context.ts";
import type { Engine } from "../src/ragents/engine.ts";
import { chatProduct } from "./fixtures/chat-product.ts";

const suiteDirectory = await realpath(await mkdtemp(path.join(tmpdir(), "ragents-run-continue-")));
const operator = ["runs.read", "runs.write", "runs.create", "runs.inspect", "runs.delete"];
await writeFile(path.join(suiteDirectory, "ragents.config.continue.ts"), `export const config = {};
export const users = [
  { id: "alice", label: "Alice", password: "alice-password", rights: ${JSON.stringify(operator)} },
  { id: "bob", label: "Bob", password: "bob-password", rights: ${JSON.stringify(operator)} },
  { id: "admin", label: "Admin", password: "admin-password", rights: ["*"] },
];
`);
Object.assign(process.env, modelProviderEnvironment, {
  DATA_DIR: path.join(suiteDirectory, "data"),
  PRODUCT_PROFILE: "continue",
  PRODUCT_ID: "test",
  PRODUCT_TITLE: "Test",
  RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off",
});
delete process.env.ACCESS_TOKEN;
const { loadConfigFile } = await import("../src/config-file.ts");
await loadConfigFile(suiteDirectory);
const { RunSessionProvider } = await import("../src/provider.ts");
const { layout } = await import("../src/layout.ts");
const { composeProfile } = await import("../src/profile/compose.ts");
const { registerPluginFolder } = await import("../src/plugin-support/plugins-root.ts");
const { hostRoot } = await import("../src/host-version.ts");
const { productRuntimeToken } = await import("../src/ragents/product-runtime.ts");
const { profileAccessFor } = await import("../src/ragents/profile-access.ts");
const { chatEventProjection } = await import("../src/access-projection.ts");
const { assertRunAccess } = await import("../src/api/rights.ts");
const { RpcDispatcher } = await import("../src/rpc/dispatcher.ts");
const { RpcHttpTransport } = await import("../src/rpc/http-transport.ts");
const { plugin: workspacePlugin } = await import("../../../plugins/ragents.workspace/server/index.ts");
const { plugin: documentsPlugin } = await import("../../../plugins/ragents.documents/server/index.ts");
const { plugin: askPlugin } = await import("../../../plugins/ragents.ask/server/index.ts");
const productDirectory = path.join(suiteDirectory, "test.product");
await mkdir(productDirectory);
registerPluginFolder("test.product", productDirectory);
const skillDirectory = path.join(suiteDirectory, "skills", "demo");
await mkdir(skillDirectory, { recursive: true });
await writeFile(path.join(skillDirectory, "SKILL.md"), "---\nname: demo\ndescription: Demo.\n---\nDemo.\n");
const faux = registerFauxProvider({ models: [{ id: "continue-model", reasoning: false, input: ["text", "image"] }], tokensPerSecond: 100_000 });
after(async () => {
  faux.unregister();
  await rm(suiteDirectory, { recursive: true, force: true });
});

const CLIENT = "laptop-0001";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const freshBinding = { machine: "server", folder: "fresh" } as const;

const until = async (condition: () => boolean, description: string): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const productPlugin = { create: () => ({ manifest: { id: "test.product" }, register: (host: PluginRegistration) => {
  const model = faux.getModel();
  host.provide(productRuntimeToken, chatProduct("coordinator", { prompt: "Help the user.", runTitle: "New" }));
  host.profiles({
    id: "test.models",
    models: () => [{ driver: "agent", provider: model.provider, model: model.id, label: "Continue model", thinking: ["off"] }],
    providers: () => [{ id: model.provider, config: { api: faux.api, baseUrl: model.baseUrl, apiKey: "faux-only-key", models: faux.models } }],
    profiles: () => [{ name: "coordinator", description: "Coordinator", driver: "agent", provider: model.provider, model: model.id, thinking: "off", turnTimeoutMs: null, isolateWorkspace: false }],
  });
  host.skills({ id: "test.skills", paths: () => [skillDirectory] });
  host.startEntries({ id: "test.fixed", title: "On the server", description: "Always works on the server.", action: "skill", skill: "demo", category: "Examples", prompt: "Go",
    fixedStartOptions: { [WORKSPACE_BINDING_OPTION_ID]: freshBinding } });
} }) };

/** A host with users behind real HTTP; the bearer token is the user's ID. */
const startHost = async (t: TestContext) => {
  const modules = new Map<string, import("../src/plugin-support/plugin-module.ts").PluginModule>([
    ["ragents.workspace", workspacePlugin], ["ragents.documents", documentsPlugin], ["ragents.ask", askPlugin], ["test.product", productPlugin],
  ]);
  const provider = new RunSessionProvider((bridges) => composeProfile({ product: { id: "test", title: "Test" },
    pluginIds: [...modules.keys()], modules, web: new Map(), executor: [] }, bridges), undefined);
  await provider.init();
  const { engine } = provider as unknown as { engine: Engine };
  const transport = new RpcHttpTransport({ dispatcher: new RpcDispatcher({
    methods: provider.plugins.methods, channels: provider.plugins.channels,
    assertRunReachable: (access, runId, operates) => assertRunAccess(access, runId, operates, provider.runAccess()),
  }) });
  const server = createServer((request, response) => {
    const access = profileAccessFor(request.headers.authorization?.replace("Bearer ", "") ?? null);
    void transport.handle(request, response, new URL(request.url ?? "/", "http://test"), access, true)
      .then((handled) => { if (!handled) response.writeHead(404).end(); });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server without port");
  const url = `http://127.0.0.1:${address.port}`;
  const clients: ReturnType<typeof workspaceClientTransport>[] = [];
  const signedIn = (user: string) => {
    const client = workspaceClientTransport(url, user);
    clients.push(client);
    return client;
  };
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const client of clients) client.rpc.close();
    transport.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await provider.shutdown();
  };
  t.after(close);
  const workstation = async (user: string, folders: string[], id = CLIENT) => {
    const client = signedIn(user);
    const workspace = new WorkspaceClient(client, { id, label: "Laptop", hostname: "laptop", platform: process.platform, folders,
      runsDirectory: path.join(suiteDirectory, "workstation-runs") }, { hostRoot });
    await workspace.register();
    assert.deepEqual(workspace.status, { kind: "registered" });
    return { client, workspace };
  };
  const settled = async (runId: string) => {
    await engine.scheduler.waitForIdle();
    await until(() => !(provider as unknown as { sessions: Map<string, { running: boolean }> }).sessions.get(runId)?.running, "the idle run");
  };
  const say = async (runId: string, text: string, attachments?: { name: string; mediaType: string; data: string }[], entryId?: string) => {
    await (await provider.get(runId)).send(text, attachments, undefined, { id: "alice", label: "Alice" }, entryId);
    await settled(runId);
  };
  const metadataOf = async (runId: string) =>
    (await provider.list()).find((run) => run.id === runId)?.metadata?.[WORKSPACE_METADATA_ID] as WorkspaceSessionMetadata | undefined;
  return { provider, engine, signedIn, workstation, settled, say, metadataOf, close };
};

const project = async (name: string): Promise<string> => {
  const directory = path.join(suiteDirectory, "projects", name);
  await mkdir(directory, { recursive: true });
  return directory;
};

/** Every folder a run can leave behind; an interrupted copy must not add one. */
const storedRuns = async (): Promise<readonly string[]> =>
  (await Promise.all([layout.sessionsDir, layout.runsDir].map(async (directory) => existsSync(directory) ? await readdir(directory) : []))).flat().sort();

/** The skill preselection asks the model without tools; only the agent's own calls take the next answer and are recorded. */
const answerWith = (...answers: FauxResponseStep[]): Context[] => {
  const contexts: Context[] = [];
  const respond: FauxResponseStep = (context, options, state, model) => {
    if (!context.tools?.length) return fauxAssistantMessage("ABSTAIN");
    contexts.push({ systemPrompt: context.systemPrompt, messages: structuredClone(context.messages) });
    const answer = answers[contexts.length - 1];
    if (!answer) throw new Error("The model was asked more often than expected");
    return typeof answer === "function" ? answer(context, options, state, model) : answer;
  };
  faux.setResponses(Array.from({ length: 30 }, () => respond));
  return contexts;
};

const call = (name: string, input: Record<string, unknown>) => fauxAssistantMessage([fauxToolCall(name, input, { id: randomUUID() })], { stopReason: "toolUse" });

const stateOf = (engine: Engine, runId: string, pluginId: string): unknown =>
  engine.runtime.view(runId).pluginStates.find((entry) => entry.pluginId === pluginId && entry.scope.kind === "run")?.state;

const refusedWith = (code: string) => (error: unknown): boolean => {
  assert.ok(error instanceof RpcError, String(error));
  assert.equal(error.domainCode, code, error.message);
  return true;
};

test("the owner continues a server run in a folder of the own workstation: the copy has history, attachments and documents, knows the change, works there and survives a restart", { timeout: 60_000 }, async (t) => {
  const folder = await project("shop");
  await writeFile(path.join(folder, "app.txt"), "local content\n");
  const host = await startHost(t);
  const runId = "server-question";
  const before = answerWith(
    call("write", { file_path: "draft.txt", content: "server draft\n" }),
    call("write", { file_path: "@documents/plan.md", content: "# Plan\n" }),
    fauxAssistantMessage("I cannot change your code from here."),
  );
  await host.say(runId, "How does the shop work?", [
    { name: "screen.png", mediaType: "image/png", data: PNG },
    { name: "orders.bin", mediaType: "application/octet-stream", data: Buffer.from("order,amount\n").toString("base64") },
  ]);
  assert.equal(before.length, 3);
  assert.equal((await host.metadataOf(runId))?.continuable, true);
  const original = JSON.stringify(host.engine.runtime.view(runId));
  const originalEvents = host.engine.runtime.events(runId).length;

  const { client } = await host.workstation("alice", [folder]);
  const request = { runId, commandId: "continue-shop", client: CLIENT, path: folder };
  const { runId: copyId } = await client.rpc.call(workspaceContracts.continueRun, request);
  assert.notEqual(copyId, runId);
  await host.engine.scheduler.waitForIdle();
  assert.equal(before.length, 3, "the copy starts no turn by itself");
  assert.equal(JSON.stringify(host.engine.runtime.view(runId)), original, "the original stays unchanged");
  assert.equal(host.engine.runtime.events(runId).length, originalEvents);

  const copy = host.engine.runtime.view(copyId);
  assert.deepEqual(copy.turns.map((turn) => turn.status), host.engine.runtime.view(runId).turns.map((turn) => turn.status));
  assert.equal(host.engine.runtime.state(copyId).ownerUserId, "alice");
  assert.deepEqual(stateOf(host.engine, copyId, WORKSPACE_BINDING_OPTION_ID), { machine: { client: CLIENT, label: "Laptop" }, folder: { path: folder } });
  assert.equal(stateOf(host.engine, copyId, WORKSPACE_ACCESS_OPTION_ID), "strict");
  assert.deepEqual(stateOf(host.engine, copyId, WORKSPACE_GRANTS_STATE_ID), []);
  assert.deepEqual(stateOf(host.engine, copyId, WORKSPACE_ALLOWED_CALLS_STATE_ID), []);
  assert.equal((await host.metadataOf(copyId))?.continuable, false);
  assert.deepEqual(await client.rpc.call(workspaceContracts.continueRun, request), { runId: copyId }, "the same command returns the same copy");
  await assert.rejects(client.rpc.call(workspaceContracts.continueRun, { ...request, path: path.join(folder, "src") }), refusedWith("command-id-collision"));

  const chat: { kind: string; text?: string }[] = [];
  (await host.provider.get(copyId)).subscribe((event) => chat.push(event as { kind: string; text?: string }));
  const note = chat.filter((event) => event.kind === "system").at(-1)?.text ?? "";
  assert.match(note, new RegExp(`now works in the folder ${folder} on the workstation Laptop`));
  assert.match(note, /files in the original run's folder on the server were not copied/);
  const colleague = createAccessContext({ enabled: true, user: { id: "alice", label: "Alice", rights: ["runs.read", "runs.write", "runs.create"] } });
  const shown = chat.map((event) => chatEventProjection(colleague, host.provider.plugins)(event as RunChatEvent)).filter((event) => event?.kind === "system");
  assert.ok(shown.some((event) => event?.kind === "system" && event.text === note), "the owner reads the note without runs.inspect");
  assert.ok(chat.some((event) => JSON.stringify(event).includes("How does the shop work?")), "the chat of the copy shows the history");
  const attachment = host.engine.runtime.view(copyId).artifacts[0]!;
  assert.equal(Buffer.from((await host.provider.get(copyId)).attachment(attachment.id).content).toString("base64"), PNG);
  const attached = await readdir(path.join(layout.sessionDir(runId), "attachments"));
  assert.ok(attached.some((name) => name.endsWith("orders.bin")), attached.join(", "));
  assert.deepEqual(await readdir(path.join(layout.sessionDir(copyId), "attachments")), attached);
  assert.equal(await readFile(path.join(layout.sessionDir(copyId), "plugins", "ragents.documents", "documents", "plan.md"), "utf8"), "# Plan\n");
  assert.equal(existsSync(path.join(layout.sessionDir(copyId), "plugins", "ragents.workspace", "workspace", "draft.txt")), false);
  assert.equal(existsSync(path.join(folder, "draft.txt")), false);

  await host.close();
  const restarted = await startHost(t);
  await restarted.workstation("alice", [folder]);
  const later = answerWith(
    call("read", { file_path: "app.txt" }),
    call("write", { file_path: "app.txt", content: "changed by the copy\n" }),
    call("read", { file_path: "@documents/plan.md" }),
    call("read", { file_path: `@attachments/${attached.find((name) => name.endsWith("orders.bin"))}` }),
    fauxAssistantMessage("Changed."),
    fauxAssistantMessage("Again."),
  );
  await restarted.say(copyId, "Change app.txt.");
  assert.equal(await readFile(path.join(folder, "app.txt"), "utf8"), "changed by the copy\n");
  const first = JSON.stringify(later[0]!.messages);
  assert.match(first, /How does the shop work\?/);
  assert.match(first, /I cannot change your code from here\./);
  assert.ok(first.includes(note.slice(0, 60)), "the model reads the note with the next message");
  assert.ok(first.indexOf(note.slice(0, 60)) > first.indexOf("I cannot change your code from here."), "the note follows the history");
  assert.match(later[0]!.systemPrompt ?? "", /on the workstation/);
  assert.doesNotMatch(later[0]!.systemPrompt ?? "", /Strict access on the server/);
  assert.match(JSON.stringify(later[3]!.messages.at(-1)), /# Plan/);
  assert.match(JSON.stringify(later[4]!.messages.at(-1)), /order,amount/);
  assert.ok(await readdir(layout.sessionsDir).then((ids) => ids.includes(runId)));
  await restarted.say(copyId, "And now?");
  assert.equal(JSON.stringify(later[5]!.messages).split(note.slice(0, 60)).length - 1, 1, "the note is given once");
});

test("a copy is refused for another user, a working or waiting run, a foreign workstation, an unoffered folder, a fixed workspace and an already bound run", { timeout: 60_000 }, async (t) => {
  const folder = await project("refusals");
  const host = await startHost(t);
  const { client: alice } = await host.workstation("alice", [folder]);
  const { client: bob } = await host.workstation("bob", [folder], "bobs-laptop-01");
  const { client: admin } = await host.workstation("admin", [folder], "admin-laptop-1");
  const runId = "refused-run";
  answerWith(fauxAssistantMessage("Answer."));
  await host.say(runId, "Question?");
  const stored = await storedRuns();
  const request = (client: string, changes: Record<string, string> = {}) => ({ runId, commandId: randomUUID(), client, path: folder, ...changes });
  const { ownerId } = host.engine.runtime.view(runId);
  host.engine.runtime.shareRun({ actorId: ownerId, commandId: "share-refused" }, runId, { sharing: { everyone: null, users: [{ userId: "bob", access: "write" }] }, changedBy: "alice" });
  await assert.rejects(bob.rpc.call(workspaceContracts.continueRun, request("bobs-laptop-01")), refusedWith("workspace-continue-owner"));
  await assert.rejects(admin.rpc.call(workspaceContracts.continueRun, request("admin-laptop-1")), refusedWith("workspace-continue-owner"));
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request("bobs-laptop-01")), refusedWith("workspace-client-disconnected"));
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request(CLIENT, { path: suiteDirectory })), refusedWith("workspace-client-folder"));

  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  answerWith(async () => { await held; return fauxAssistantMessage("Late."); });
  const working = host.say(runId, "Think longer.");
  await until(() => host.engine.runtime.view(runId).turns.at(-1)?.status === "running", "the running turn");
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request(CLIENT)), refusedWith("run-copy-running"));
  release();
  await working;
  host.engine.runtime.proposeAction({ actorId: ownerId, commandId: "open-question" }, runId, { owner: "test.product", title: "Continue?" });
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request(CLIENT)), refusedWith("run-copy-unsupported"));
  assert.deepEqual(await storedRuns(), stored, "a refusal leaves nothing behind");

  answerWith(fauxAssistantMessage("Fixed."));
  await host.say("fixed-run", "Work on the server.", undefined, "test.fixed");
  assert.equal((await host.metadataOf("fixed-run"))?.continuable, false);
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request(CLIENT, { runId: "fixed-run" })), refusedWith("workspace-continue-binding"));

  answerWith(fauxAssistantMessage("Free."));
  await host.say("free-run", "Question?");
  const { runId: copyId } = await alice.rpc.call(workspaceContracts.continueRun, request(CLIENT, { runId: "free-run" }));
  await assert.rejects(alice.rpc.call(workspaceContracts.continueRun, request(CLIENT, { runId: copyId })), refusedWith("workspace-continue-binding"));
});

test("a failure before, during or after the fork leaves neither run nor storage behind, and the same command then succeeds", { timeout: 60_000 }, async (t) => {
  const folder = await project("failures");
  const host = await startHost(t);
  const { client } = await host.workstation("alice", [folder]);
  const runId = "failing-run";
  answerWith(call("write", { file_path: "@documents/plan.md", content: "# Plan\n" }), fauxAssistantMessage("Answer."));
  await host.say(runId, "Question?");
  const stored = await storedRuns();
  const runs = host.engine.journal.runIds();
  const request = { runId, commandId: "continue-failing", client: CLIENT, path: folder };
  const attempt = () => client.rpc.call(workspaceContracts.continueRun, request);

  const { journal } = host.engine;
  const adopt = t.mock.method(journal, "adopt", () => { throw new Error("The disk is full."); });
  await assert.rejects(attempt());
  adopt.mock.restore();
  assert.deepEqual(await storedRuns(), stored);
  assert.deepEqual(journal.runIds(), runs);

  const workspace = t.mock.method(host.provider as unknown as { sessionWorkspace: () => Promise<never> }, "sessionWorkspace", () => Promise.reject(new Error("The folder is gone.")));
  await assert.rejects(attempt());
  workspace.mock.restore();
  assert.deepEqual(await storedRuns(), stored);
  assert.deepEqual(journal.runIds(), runs);
  assert.deepEqual((await host.provider.list()).filter((run) => run.locked), []);

  const [one, two] = await Promise.all([attempt(), attempt()]);
  assert.deepEqual(one, two, "two requests at once make one copy");
  assert.equal(journal.runIds().length, runs.length + 1);
});

test("an answered question of the original starts nothing in the copy", { timeout: 60_000 }, async (t) => {
  const folder = await project("answers");
  const host = await startHost(t);
  const { client } = await host.workstation("alice", [folder]);
  const runId = "asking-run";
  answerWith(
    call("ask_user", { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Blue", description: "" }, { label: "Green", description: "" }] }] }),
    fauxAssistantMessage("Waiting."), fauxAssistantMessage("Blue it is."),
  );
  await host.say(runId, "Paint it.");
  const action = host.engine.runtime.view(runId).actions.find((entry) => entry.status === "pending")!;
  await client.rpc.call(askContracts.answer, { runId, actionId: action.id, answers: [{ selected: ["Blue"] }] });
  await host.settled(runId);
  await until(() => host.engine.runtime.view(runId).inputs.every((input) => input.lifecycle.kind !== "pending"), "the delivered answer");
  await host.settled(runId);
  const calls = faux.state.callCount;
  const { runId: copyId } = await client.rpc.call(workspaceContracts.continueRun, { runId, commandId: "continue-asking", client: CLIENT, path: folder });
  await host.settled(copyId);
  assert.equal(host.engine.runtime.view(copyId).inputs.length, host.engine.runtime.view(runId).inputs.length);
  assert.equal(faux.state.callCount, calls);
});
