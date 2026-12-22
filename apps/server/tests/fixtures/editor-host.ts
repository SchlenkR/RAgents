import { modelProviderEnvironment } from "./profile-composition/profiles.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, type TestContext } from "node:test";
import { registerFauxProvider } from "@ragents/ai";
import { createAccessContext, type PluginRegistration } from "@ragents/engine";
import { EXECUTOR_CONTRIBUTION_FILE, loadExecutorContribution } from "@ragents/workspace-executor";
import { coreChannels, coreMethods } from "../../src/api/core-methods.ts";
import { attachmentContentRoute } from "../../src/api/delivery.ts";
import { assertRunAccess } from "../../src/api/rights.ts";
import { RpcDispatcher } from "../../src/rpc/dispatcher.ts";
import { RpcHttpTransport } from "../../src/rpc/http-transport.ts";
import { chatProduct } from "./chat-product.ts";

export const root = path.resolve(import.meta.dirname, "../../../..");
export const directory = await mkdtemp(path.join(tmpdir(), "ragents-editor-host-"));
const fixtureUsers = [
  { id: "alice", label: "User", rights: ["*"] },
  { id: "bob", label: "Other user", rights: ["runs.read", "runs.write", "runs.create", "runs.inspect", "ragents.workspace.read", "ragents.workspace.write", "ragents.mcp.read"] },
  { id: "carol", label: "User without details", rights: ["runs.read", "runs.write", "runs.create", "ragents.workspace.read", "ragents.workspace.write"] },
];
const tokens = ["test-user-token", "fixture-other-user-token", "fixture-limited-user-token"];
export const environment = { DATA_DIR: path.join(directory, "data"), PRODUCT_PROFILE: "core", PRODUCT_ID: "test-editor", PRODUCT_TITLE: "Editor fixture",
  PRODUCT_PROFILE_FILE: path.join(directory, "ragents.config.core.ts"),
  RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off", RAGENTS__HOST__MODEL_ALIASES: undefined, ...modelProviderEnvironment, RAGENTS__MCP__MCP_SERVERS: undefined, ACCESS_TOKEN: undefined };
const previous = new Map(Object.keys(environment).map((key) => [key, process.env[key]]));
for (const [key, value] of Object.entries(environment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
after(async () => {
  for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(directory, { recursive: true, force: true });
});
await writeFile(environment.PRODUCT_PROFILE_FILE, `export const config = {};\nexport const users = ${JSON.stringify(fixtureUsers.map((user) => ({ ...user, password: "fixture-password" })))};\n`);
const { loadConfigFile } = await import("../../src/config-file.ts");
await loadConfigFile(directory);

export const until = async (test: () => boolean | Promise<boolean>, label: string): Promise<void> => {
  const deadline = Date.now() + 15_000;
  while (!await test()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

export const editorHost = async (t: TestContext) => {
  const { RunSessionProvider } = await import("../../src/provider.ts");
  const { composeProfile } = await import("../../src/profile/compose.ts");
  const { registerPluginFolder } = await import("../../src/plugin-support/plugins-root.ts");
  const { productRuntimeToken } = await import("../../src/ragents/product-runtime.ts");
  const { productStartOptions } = await import("../../src/plugin-support/product-start-options.ts");
  const { plugin: workspace } = await import("../../../../plugins/ragents.workspace/server/index.ts");
  const { plugin: mcp } = await import("../../../../plugins/ragents.mcp/server/index.ts");
  const { plugin: todo } = await import("../../../../plugins/ragents.todo/server/index.ts");
  const { plugin: ask } = await import("../../../../plugins/ragents.ask/server/index.ts");
  const faux = registerFauxProvider({ provider: "editor-fixture", models: [{ id: "editor-fast", reasoning: true }, { id: "editor-deep", reasoning: true }], tokensPerSecond: 100_000 });
  const model = faux.getModel();
  const productDirectory = path.join(directory, "test.product");
  await mkdir(productDirectory, { recursive: true });
  const skillDirectory = path.join(productDirectory, "skills", "review");
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(path.join(skillDirectory, "SKILL.md"), '---\nname: review\ndescription: Review the project\ncategory: Project\ndisable-model-invocation: true\n---\n\nReview the project.\n');
  registerPluginFolder("test.product", productDirectory);
  const product = { create: () => ({ manifest: { id: "test.product" }, register: (host: PluginRegistration) => {
    host.provide(productRuntimeToken, {
      ...chatProduct("coordinator"),
      roleFor: (view, actor) => view.primaryActorId === actor.id ? "primary" : "worker", contract: () => "", promptComposition: "test",
      systemPrompts: () => ({ mode: "fixed", options: [], defaultIds: [], shareDefault: false }),
    });
    host.profiles({ id: "test.models", models: () => faux.models.map((model) => ({ driver: "agent", provider: model.provider, model: model.id, label: model.id, thinking: ["off"] })),
      providers: () => [{ id: model.provider, config: { api: faux.api, baseUrl: model.baseUrl, apiKey: "faux-only-key", models: faux.models } }],
      profiles: () => [{ name: "coordinator", description: "Coordinator", driver: "agent", provider: model.provider, model: model.id, thinking: "off", turnTimeoutMs: null, isolateWorkspace: false }] });
    host.startOptions(...productStartOptions({ modelChoice: { options: faux.models.map(({ id }) => id), defaultModel: model.id, provider: model.provider, selectable: true, thinkingOptionsFor: () => ["off"] },
      preferredThinking: "off", systemPrompts: () => ({ mode: "fixed", options: [], defaultIds: [], shareDefault: false }) }));
    host.startEntries({ id: "test.product.review", title: "Review", description: "Review the project", action: "skill", skill: "review", category: "Project", prompt: "Review the project." });
    for (let index = 0; index < 21; index++) host.startEntries({ id: `test.product.internal-${index}`, title: "Internal review", description: "A row action", listed: false,
      action: "skill", skill: "review", category: "Project", prompt: "Review the project." });
  } }) };
  const modules = new Map([["ragents.workspace", workspace], ["test.product", product], ["ragents.mcp", mcp], ["ragents.todo", todo], ["ragents.ask", ask]]);
  const contribution = await loadExecutorContribution("ragents.mcp", path.join(root, "bundles/ragents.mcp", EXECUTOR_CONTRIBUTION_FILE));
  const provider = new RunSessionProvider((bridges) => composeProfile({ product: { id: "test-editor", title: "Editor fixture" }, pluginIds: [...modules.keys()], modules, web: new Map(), executor: [contribution] }, bridges), undefined);
  await provider.init();
  const policy = provider.runAccess();
  const sources = { sessions: provider, plugins: provider.plugins, version: "1.0.0", global: undefined,
    runOwner: (runId: string) => provider.runOwner(runId), runOwnerOnly: (runId: string) => provider.runOwnerOnly(runId), runSharing: (runId: string) => provider.runSharing(runId),
    settingsGuarded: () => false, external: { open: () => false, set: async () => undefined } };
  provider.plugins.methods.register("host", [...provider.engineMethods(), ...coreMethods(sources)]);
  provider.plugins.channels.register("host", coreChannels(sources));
  const transport = new RpcHttpTransport({ dispatcher: new RpcDispatcher({ methods: provider.plugins.methods, channels: provider.plugins.channels,
    assertRunReachable: (access, runId, operates) => assertRunAccess(access, runId, operates, policy) }) });
  const accesses = new Map(tokens.map((token, index) => [`Bearer ${token}`, createAccessContext({ enabled: true, user: fixtureUsers[index]! })]));
  const attachments = attachmentContentRoute(provider, policy);
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/health") { response.writeHead(200).end(JSON.stringify({ ok: true, pid: process.pid })); return; }
      const user = accesses.get(request.headers.authorization ?? "");
      if (!user) { response.writeHead(401).end("Sign-in required"); return; }
      if (await transport.handle(request, response, url, user, true)) return;
      if (attachments.matches(request, url)) { await attachments.handle({ request, response, url, access: user }); return; }
      response.writeHead(404).end();
    })().catch((cause) => { response.writeHead(500).end(String(cause)); });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const folder = path.join(directory, "project");
  await mkdir(folder, { recursive: true });
  const profile = path.join(directory, "ragents.config.fixture.ts");
  await writeFile(profile, 'console.log("Editor fixture profile loaded");\nexport const config = { host: { PORT: 4710 } };\n');
  /** Cuts every connection; the runs go on. */
  const disconnect = async (): Promise<void> => {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  };
  const listen = async (): Promise<void> => {
    server.listen(address.port, "127.0.0.1");
    await once(server, "listening");
  };
  t.after(async () => {
    try { await provider.shutdown(); }
    finally {
      faux.unregister();
      transport.close();
      await disconnect();
    }
  });
  return { provider, faux, url, folder, profile, disconnect, listen };
};
