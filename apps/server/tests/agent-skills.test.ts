import { modelProviderEnvironment } from "./fixtures/profile-composition/profiles.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, type Context } from "@ragents/ai";
import { capabilityNames, DomainError, type PluginContext, type PluginRegistration, type RunFunction, type ToolScope } from "@ragents/engine";
import { allGrants, executionFor } from "../../../packages/ragents/tests/support.ts";
import { chatProduct } from "./fixtures/chat-product.ts";

const suiteDirectory = await mkdtemp(path.join(tmpdir(), "ragents-agent-skills-"));
const environment = {
  DATA_DIR: path.join(suiteDirectory, "data"),
  PRODUCT_PROFILE: "core",
  PRODUCT_ID: "test-agent-skills",
  PRODUCT_TITLE: "Agent skills fixture",
  RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off",
  RAGENTS__HOST__MODEL_ALIASES: undefined,
  ...modelProviderEnvironment,
  ACCESS_TOKEN: undefined,
};
const previousEnvironment = new Map(Object.keys(environment).map((key) => [key, process.env[key]]));
for (const [key, value] of Object.entries(environment)) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
after(async () => {
  for (const [key, value] of previousEnvironment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(suiteDirectory, { recursive: true, force: true });
});

const until = async (condition: () => boolean, description: string): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const writeSkill = async (folder: string, name: string, body: string): Promise<string> => {
  const directory = path.join(suiteDirectory, "skills", folder, name);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "SKILL.md"), `---\nname: ${name}\ndescription: ${body}\n---\n${body}\n`);
  return directory;
};

test("each declared agent reads its own skill folders under one name, others only the skills for every agent", { timeout: 60_000 }, async (t) => {
  const faux = registerFauxProvider({ models: [{ id: "skills-model", reasoning: false }], tokensPerSecond: 100000 });
  const model = faux.getModel();
  const { RunSessionProvider } = await import("../src/provider.ts");
  const { composeProfile } = await import("../src/profile/compose.ts");
  const { registerPluginFolder } = await import("../src/plugin-support/plugins-root.ts");
  const { productRuntimeToken } = await import("../src/ragents/product-runtime.ts");
  const { runManagementToken } = await import("../src/ragents/global-chat.ts");
  const { runtimeProviderToken } = await import("../src/ragents/host-services.ts");
  const { sandboxServicesToken } = await import("../src/plugin-support/workspace-sandbox-host.ts");
  const { plugin: workspacePlugin } = await import("../../../plugins/ragents.workspace/server/index.ts");
  const common = await writeSkill("common", "style", "Style for every agent.");
  const folders = {
    writer: [await writeSkill("writer", "notes", "Notes of the writer.")],
    reviewer: [await writeSkill("reviewer", "notes", "Notes of the reviewer."), await writeSkill("reviewer", "checklist", "Checklist of the reviewer.")],
  };
  const productDirectory = path.join(suiteDirectory, "test.product");
  await mkdir(productDirectory);
  registerPluginFolder("test.product", productDirectory);
  const agent = (name: string) => ({ name, label: name, prompt: () => "", tools: null, capabilities: capabilityNames });
  const product = { create: () => ({ manifest: { id: "test.product" }, register: (host: PluginRegistration) => {
    host.provide(productRuntimeToken, { ...chatProduct("writer", { runTitle: "New" }), agents: [agent("writer"), agent("reviewer")] });
    host.profiles({ id: "test.models", models: () => [{ driver: "agent", provider: model.provider, model: model.id, label: "Skills model", thinking: ["off"] }],
      providers: () => [{ id: model.provider, config: { api: faux.api, baseUrl: model.baseUrl, apiKey: "faux-only-key", models: faux.models } }],
      profiles: () => ["writer", "reviewer"].map((name) => ({ name, description: name, driver: "agent" as const, provider: model.provider, model: model.id,
        thinking: "off" as const, turnTimeoutMs: null, isolateWorkspace: false })) });
    host.skills(
      { id: "test.product.common", paths: () => [common] },
      ...(["writer", "reviewer"] as const).map((name) => ({ id: `test.product.${name}`, agents: [name], paths: () => folders[name] })),
    );
  } }) };
  const modules = new Map<string, import("../src/plugin-support/plugin-module.ts").PluginModule>([
    ["ragents.workspace", workspacePlugin], ["test.product", product],
  ]);
  const provider = new RunSessionProvider((bridges) => composeProfile({ product: { id: "test-agent-skills", title: "Agent skills fixture" },
    pluginIds: [...modules.keys()], modules, web: new Map(), executor: [] }, bridges), undefined);
  t.after(async () => {
    try { await provider.shutdown(); }
    finally { faux.unregister(); }
  });
  const contexts: Context[] = [];
  const respond = (context: Context) => {
    if (!context.tools?.length) return fauxAssistantMessage("ABSTAIN");
    contexts.push({ systemPrompt: context.systemPrompt, messages: structuredClone(context.messages) });
    return contexts.length === 1
      ? fauxAssistantMessage([fauxToolCall("read", { file_path: "@skills/notes/SKILL.md" }, { id: "writer-read" })], { stopReason: "toolUse" })
      : fauxAssistantMessage("Done.");
  };
  faux.setResponses([respond, respond, respond]);
  await provider.init();
  const management = provider.plugins.service(runManagementToken)();
  const runId = await management.create({ title: "Agent skills", user: null, kind: "message", message: "Read the file." });
  await until(() => management.view(runId).turns[0]?.status !== "running", "the writer's turn");
  assert.equal(management.view(runId).turns[0]?.status, "completed", JSON.stringify(management.view(runId).turns));

  const catalog = contexts[0]?.systemPrompt ?? "";
  assert.match(catalog, /@skills\/style\/SKILL\.md/);
  assert.match(catalog, /Notes of the writer\./);
  assert.doesNotMatch(catalog, /reviewer/);
  const result = contexts[1]?.messages.find((message) => message.role === "toolResult" && message.toolName === "read");
  assert.ok(result && result.role === "toolResult");
  assert.equal(result.isError, false);
  assert.match(JSON.stringify(result.content), /Notes of the writer\./);

  const runtime = provider.plugins.service(runtimeProviderToken)();
  const spawn = (handle: string, definition?: string) => {
    const view = runtime.view(runId);
    return runtime.spawnAgent({ actorId: view.ownerId, commandId: `spawn:${handle}` }, runId, {
      handle, displayName: handle, prompt: "", ...(definition ? { definition } : {}),
      execution: executionFor(handle, { profile: "agent", isolateWorkspace: false }), grants: allGrants(), toolNames: null,
    }).actors.find((actor) => actor.handle === handle)!.id;
  };
  const reviewer = spawn("reviewer", "reviewer");
  const fork = spawn("helper");
  const tools = await provider.plugins.tools.entries().find((entry) => entry.descriptors.some((tool) => tool.name === "read"))!
    .tools({ runId } as PluginContext) as RunFunction[];
  const call = (actorId: string, name: string, input: object) => tools.find((tool) => tool.name === name)!
    .run({ signal: undefined, caller: { runId, actorId, turnId: null } } as ToolScope, `${actorId}-${name}`, input as never);
  const unknownAlias = (alias: string) => (error: unknown) =>
    error instanceof DomainError && error.code === "workspace-alias-unknown" && error.message.includes(alias);

  assert.match(JSON.stringify(await call(reviewer, "read", { file_path: "@skills/notes/SKILL.md" })), /Notes of the reviewer\./);
  assert.match(JSON.stringify(await call(reviewer, "read", { file_path: "@skills/checklist/SKILL.md" })), /Checklist of the reviewer\./);
  assert.match(JSON.stringify(await call(reviewer, "bash", { command: "cat SKILL.md", cwd: "@skills/notes" })), /Notes of the reviewer\./);
  assert.match(JSON.stringify(await call(fork, "read", { file_path: "@skills/style/SKILL.md" })), /Style for every agent\./);
  await assert.rejects(call(fork, "read", { file_path: "@skills/notes/SKILL.md" }), unknownAlias("@skills/notes"));
  const writer = management.view(runId).actors.find((actor) => actor.kind === "agent" && actor.definition === "writer")!.id;
  await assert.rejects(call(writer, "read", { file_path: "@skills/checklist/SKILL.md" }), unknownAlias("@skills/checklist"));

  const sandbox = provider.plugins.service(sandboxServicesToken);
  assert.match(JSON.stringify(await sandbox.execute(runId, "read", { file_path: "@skills/style/SKILL.md" })), /Style for every agent\./);
  await assert.rejects(sandbox.execute(runId, "read", { file_path: "@skills/notes/SKILL.md" }), unknownAlias("@skills/notes"));
  await management.stop(runId);
});
