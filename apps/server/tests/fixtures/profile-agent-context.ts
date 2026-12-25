import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { configurationVariable } from "../../src/configuration-variables.ts";
import type { Engine } from "../../src/ragents/engine.ts";
import { productRuntimeToken } from "../../src/ragents/product-runtime.ts";

export const startProductProfile = async (t: TestContext, toolNames: readonly string[], { suffix, globalAgent, warmPromptCache }: { suffix?: string; globalAgent?: string; warmPromptCache?: boolean } = {}) => {
  const directory = await mkdtemp(path.join(tmpdir(), "ragents-product-prompt-"));
  let shutdown: (() => Promise<void>) | undefined;
  t.after(async () => {
    try { await shutdown?.(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });
  const preamblePath = path.join(directory, "preamble.hbs");
  const suffixPath = path.join(directory, "suffix.hbs");
  await writeFile(preamblePath, 'Product instructions.{{#if (available "bash")}} Shell enabled.{{/if}}');
  if (suffix !== undefined) await writeFile(suffixPath, suffix);
  const profile = {
    host: {
      PRODUCT_ID: "test-assistant",
      PRODUCT_TITLE: "Test Assistant",
      DATA_DIR: path.join(directory, "data"),
      PLUGINS: ["ragents.orchestration", "ragents.workspace", "ragents.product", "ragents.processes", "ragents.ask", "ragents.overseer"],
      MODEL_PROVIDERS: [{
        id: "example", baseUrl: "https://models.invalid/v1", apiKey: { kind: "environment", name: "TEST_PROFILE_MODEL_KEY" },
        models: [
          { id: "assistant", contextWindow: 131_072, maxTokens: 16_384, reasoning: false, input: ["text"], ...(warmPromptCache ? { warmPromptCache } : {}) },
          { id: "reasoner", contextWindow: 131_072, maxTokens: 16_384, reasoning: true, input: ["text"], ...(warmPromptCache ? { warmPromptCache } : {}) },
        ],
      }],
    },
    "ragents.workspace": { PROCESS_SANDBOX: "off" },
    ...(globalAgent ? { "ragents.overseer": { GLOBAL_AGENT: globalAgent } } : {}),
    "ragents.product": {
      AGENT_PROVIDER: "example",
      DEFAULT_AGENT: "assistant",
      AGENTS: {
        assistant: {
          label: "Assistant", model: "assistant", thinking: "off", capabilities: "*",
          tools: toolNames, promptPath: "preamble.hbs", ...(suffix === undefined ? {} : { suffixPath: "suffix.hbs" }),
        },
        reader: { model: "reasoner", thinking: "low", capabilities: ["workspace.use", "script.start"], tools: ["read"], prompt: "Read a note." },
      },
    },
  };
  const profileFile = path.join(directory, "ragents.config.test-assistant.ts");
  await writeFile(profileFile, `export const config = ${JSON.stringify(profile)};\n`);
  for (const [section, values] of Object.entries(profile)) {
    for (const key of Object.keys(values)) {
      delete process.env[key];
      delete process.env[configurationVariable(section, key)];
    }
  }
  for (const key of ["RAGENTS__HOST__MODEL_ALIASES", "RAGENTS__PRODUCT__SYSTEM_PROMPTS_DIR", "RAGENTS__HOST__TITLE_MODEL"]) delete process.env[key];
  process.env.PRODUCT_PROFILE = "test-assistant";
  process.env.PRODUCT_PROFILE_FILE = profileFile;
  process.env.TEST_PROFILE_MODEL_KEY = "test-key";
  const { loadConfigFile, validateConfiguration, validateConfigurationVariables } = await import("../../src/config-file.ts");
  await loadConfigFile();
  const { config, hostConfigDescriptors } = await import("../../src/config.ts");
  const { RunSessionProvider } = await import("../../src/provider.ts");
  const { loadPlugins } = await import("../../src/profile/plugin-discovery.ts");
  const { composeProfile } = await import("../../src/profile/compose.ts");
  const loaded = await loadPlugins(config.plugins);
  validateConfigurationVariables(loaded.known);
  const start = async () => {
    const provider = new RunSessionProvider((bridges) => composeProfile({
      product: { id: config.productId, title: config.productTitle }, pluginIds: config.plugins,
      modules: loaded.modules, web: loaded.web, executor: loaded.executor,
    }, bridges), undefined);
    validateConfiguration({
      hostDescriptors: hostConfigDescriptors, knownPluginIds: loaded.known, activePluginIds: config.plugins,
      declaredFor: (id) => provider.plugins.config.publicEntries(id),
    });
    shutdown = () => provider.shutdown();
    await provider.init();
    return { provider, engine: (provider as unknown as { engine: Engine }).engine };
  };
  const started = await start();
  const reopen = async (assistantTools?: readonly string[]) => {
    await shutdown?.();
    if (assistantTools) Object.assign(started.provider.plugins.service(productRuntimeToken).agents.find((agent) => agent.name === "assistant")!, { tools: assistantTools });
    return start();
  };
  return { ...started, reopen };
};
