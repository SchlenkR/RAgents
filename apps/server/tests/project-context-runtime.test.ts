import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, type Context } from "@ragents/ai";
import { unrestrictedAccess, type PluginRegistration } from "@ragents/engine";
import { WORKSPACE_BINDING_OPTION_ID } from "../../../plugins/ragents.workspace/contract.ts";
import { id } from "../../../plugins/ragents.project-context/contract.ts";
import { projectSlug } from "../../../plugins/ragents.project-context/executor/project.ts";
import { journalChatEventsOf } from "../src/ragents/journal-chat-events.ts";
import { chatProduct } from "./fixtures/chat-product.ts";
import { modelProviderEnvironment } from "./fixtures/profile-composition/profiles.ts";

test("project context in a composed server", { timeout: 60_000 }, async (t) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "project-context-runtime-")));
  const user = join(temp, "user");
  const memoryFor = (folder: string) => join(user, "projects", projectSlug(folder), "memory");
  const environment = {
    ...modelProviderEnvironment, DATA_DIR: join(temp, "data"), PRODUCT_PROFILE: "core",
    PRODUCT_ID: "test-context", PRODUCT_TITLE: "Project context", RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off",
    RAGENTS__PROJECT_CONTEXT__PROJECT_CONTEXT_USER_DIRECTORY: user, RAGENTS__PROJECT_CONTEXT__PROJECT_CONTEXT_MEMORY_WRITE: "0",
  };
  const saved = { ...process.env };
  Object.assign(process.env, environment);
  delete process.env.RAGENTS__HOST__MODEL_ALIASES;
  const faux = registerFauxProvider({ models: [{ id: "example", reasoning: false }], tokensPerSecond: 100000 });
  t.after(async () => {
    faux.unregister();
    for (const key of [...Object.keys(environment), "RAGENTS__HOST__MODEL_ALIASES"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await rm(temp, { recursive: true, force: true });
  });
  const model = faux.getModel();
  const { RunSessionProvider } = await import("../src/provider.ts");
  const { composeProfile } = await import("../src/profile/compose.ts");
  const { loadPlugins } = await import("../src/profile/plugin-discovery.ts");
  const { registerPluginFolder } = await import("../src/plugin-support/plugins-root.ts");
  const { productRuntimeToken } = await import("../src/ragents/product-runtime.ts");
  const { runManagementToken } = await import("../src/ragents/global-chat.ts");
  const loaded = await loadPlugins(["ragents.workspace", id]);
  const product = "test.product";
  await mkdir(join(temp, product));
  registerPluginFolder(product, join(temp, product));
  const compaction = { threshold: 80000, keepRecentTokens: 4000, summaryTokens: 2000, onInstructionChange: true };
  const modules = new Map(loaded.modules);
  modules.set(product, { create: () => ({ manifest: { id: product }, register(host: PluginRegistration) {
    host.provide(productRuntimeToken, chatProduct("assistant"));
    host.profiles({
      id: "test.models",
      models: () => [{ driver: "agent", provider: model.provider, model: model.id, label: "Example", thinking: ["off"] }],
      providers: () => [{ id: model.provider, config: { api: faux.api, baseUrl: model.baseUrl, apiKey: "test-key", models: [{ ...model, compaction }] } }],
      profiles: () => [{ name: "assistant", description: "Test", driver: "agent", provider: model.provider, model: model.id,
        thinking: "off", turnTimeoutMs: null, isolateWorkspace: false }],
    });
  } }) });
  const provider = new RunSessionProvider((bridges) => composeProfile({
    product: { id: environment.PRODUCT_ID, title: environment.PRODUCT_TITLE },
    pluginIds: [...modules.keys()], modules, web: loaded.web, executor: loaded.executor,
  }, bridges), undefined);
  try {
    await provider.init();
    const management = provider.plugins.service(runManagementToken)();
    const start = async (folder: string, respond = async (_index: number) => fauxAssistantMessage("Done.")) => {
      const contexts: Context[] = [];
      const next = async (context: Context) => {
        if (!context.tools?.length) return fauxAssistantMessage("Previous examples reviewed.");
        contexts.push({ ...context, messages: structuredClone(context.messages) });
        return respond(contexts.length);
      };
      faux.setResponses(Array.from({ length: 10 }, () => next));
      const runId = await management.create({ title: "Test", user: null, kind: "message", message: "Review examples.",
        options: { [WORKSPACE_BINDING_OPTION_ID]: { machine: "server", folder: { path: folder } } } });
      const events = () => management.events(runId);
      const reports = () => events().filter((event) =>
        (event.type === "plugin.state-replaced" || event.type === "plugin.state-patched") && event.payload.pluginId === id);
      const finish = async (index: number, status = "completed") => {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          const turn = management.view(runId).turns[index];
          if (turn && turn.status !== "running") {
            assert.equal(turn.status, status, JSON.stringify(turn));
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.fail("Turn timed out");
      };
      const send = async () => {
        const index = management.view(runId).turns.length;
        await management.send(runId, "Continue.", unrestrictedAccess);
        await finish(index);
      };
      return { contexts, events, reports, finish, send, stop: () => management.stop(runId) };
    };

    await t.test("each turn uses one snapshot and on-access rules return after compaction", async () => {
      const folder = join(temp, "project");
      await mkdir(join(folder, "src"), { recursive: true });
      await mkdir(join(folder, ".claude/rules"), { recursive: true });
      await writeFile(join(folder, "CLAUDE.md"), "Use compact examples.");
      await writeFile(join(folder, "src/CLAUDE.md"), "Prefer named exports.");
      await writeFile(join(folder, "src/demo.ts"), "export const total = 3;");
      await writeFile(join(folder, ".claude/rules/style.md"), '---\npaths: "src/**/*.ts"\n---\nKeep types explicit.');
      const { contexts, reports, finish, send, stop } = await start(folder, async (index) => {
        if (index === 1) await writeFile(join(folder, "CLAUDE.md"), "Use detailed examples.");
        return index <= 2 || index === 4 ? fauxAssistantMessage([fauxToolCall("read", { file_path: "src/demo.ts" },
          { id: "read-" + index })], { stopReason: "toolUse" }) : fauxAssistantMessage("Done.");
      });
      await finish(0);
      assert.equal(contexts.length, 3);
      assert.match(contexts[0].systemPrompt!, /project instructions: CLAUDE.md\]\nUse compact examples/);
      assert.doesNotMatch(contexts[0].systemPrompt!, /Prefer named|Keep types|memory_store/);
      assert.ok(contexts[0].tools?.some((tool) => tool.name === "memory_search"));
      assert.ok(!contexts[0].tools?.some((tool) => tool.name === "memory_store"));
      assert.match(contexts[2].systemPrompt!, /Use compact examples/);
      const results = contexts[2].messages.filter((message) => message.role === "toolResult");
      assert.match(JSON.stringify(results[0]), /export const total/);
      assert.match(JSON.stringify(results[0]), /Prefer named exports/);
      assert.match(JSON.stringify(results[0]), /Keep types explicit/);
      assert.doesNotMatch(JSON.stringify(results[1]), /Prefer named|Keep types/);
      assert.equal(reports().length, 2);
      assert.match(JSON.stringify(reports()), /style.md/);
      assert.doesNotMatch(JSON.stringify(reports()), /Use compact|Prefer named|Keep types/);
      await send();
      assert.match(contexts[3].systemPrompt!, /Use detailed examples/);
      assert.match(JSON.stringify(contexts[4].messages.at(-1)), /Prefer named exports/);
      assert.equal(reports().length, 4);
      await send();
      assert.equal(reports().length, 4);
      await stop();
    });

    await t.test("index and pinned edits change the prompt while only instructions trigger a checkpoint", async () => {
      const folder = join(temp, "shared");
      const memory = memoryFor(folder);
      await mkdir(folder);
      await mkdir(memory, { recursive: true });
      const index = join(memory, "MEMORY.md");
      const instructions = join(folder, "CLAUDE.md");
      const pin = (body: string) => writeFile(join(memory, "note.md"), "---\nmetadata:\n  pinned: true\n---\n" + body);
      await writeFile(instructions, "Initial instructions.");
      await writeFile(index, "Initial index.");
      await pin("Initial pin.");
      const { contexts, events, reports, finish, send, stop } = await start(folder);
      const fingerprints = () => events().filter((event) => event.type === "model.input.presented")
        .map((event) => event.payload.instructionFingerprint);
      const reasons = () => events().filter((event) => event.type === "context.compacted").map((event) => event.payload.reason);
      await finish(0);
      const [original] = fingerprints();
      assert.match(original!, /^[a-f0-9]{64}$/);
      assert.match(contexts[0].systemPrompt!, /Initial instructions[\s\S]*Initial index[\s\S]*Initial pin/);
      await writeFile(index, "Updated index.");
      await send();
      assert.match(contexts[1].systemPrompt!, /Updated index[\s\S]*Initial pin/);
      assert.doesNotMatch(contexts[1].systemPrompt!, /Initial index/);
      assert.deepEqual(fingerprints(), [original, original]);
      await pin("Updated pin.");
      await send();
      assert.match(contexts[2].systemPrompt!, /Updated index[\s\S]*Updated pin/);
      assert.deepEqual(fingerprints(), [original, original, original]);
      assert.deepEqual(reasons(), []);
      await writeFile(instructions, "Updated instructions.");
      await send();
      assert.match(contexts[3].systemPrompt!, /Updated instructions[\s\S]*Updated index[\s\S]*Updated pin/);
      assert.match(fingerprints()[3]!, /^[a-f0-9]{64}$/);
      assert.notEqual(fingerprints()[3], original);
      assert.deepEqual(reasons(), ["instructions-changed"]);
      assert.equal(reports().length, 4);
      await stop();
    });

    await t.test("a failed preload reports the cause before model dispatch and the next input retries", async () => {
      const folder = join(temp, "retry");
      const memory = memoryFor(folder);
      await mkdir(folder);
      await mkdir(dirname(memory), { recursive: true });
      await symlink(folder, memory, "dir");
      const { contexts, events, reports, finish, send, stop } = await start(folder);
      await finish(0, "failed");
      const error = events().find((event) => event.type === "runtime.output.recorded");
      assert.match(error!.payload.text, /The turn failed: .*memory path.*redirected links/);
      const [notice] = journalChatEventsOf(error!, undefined, () => []);
      assert.ok(notice.kind === "system" && notice.text === error!.payload.text);
      const ended = events().find((event) => event.type === "turn.finished");
      assert.ok(ended?.payload.outcome === "failed" && ended.payload.reason === error!.payload.text);
      assert.equal(contexts.length, 0);
      assert.equal(reports().length, 0);
      assert.ok(!events().some((event) => event.type === "model.input.presented"));
      await rm(memory);
      await mkdir(memory);
      await writeFile(join(memory, "MEMORY.md"), "Recovered index.");
      await send();
      assert.match(contexts[0].systemPrompt!, /Recovered index/);
      assert.equal(reports().length, 1);
      await stop();
    });
  } finally { await provider.shutdown(); }
});
