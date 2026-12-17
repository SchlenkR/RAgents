import {
  builtinProfiles,
  type AgentProfile,
  type CatalogModel,
  type PluginHost,
  type RAgentsPlugin,
} from "@ragents/engine";
import { modelLabel } from "@ragents/host/plugin-support/model-aliases.js";
import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
import { productStartOptions } from "@ragents/host/plugin-support/product-start-options.js";
import { ProductModelSettingsStore, productModelSettingsMethods } from "@ragents/host/plugin-support/product-model-settings.js";
import { systemPromptSelectionPrompt } from "@ragents/host/plugin-support/prompt.js";
import { roleThinkingLevel } from "@ragents/host/plugin-support/thinking-level.js";
import { productAgent, productRuntimeToken } from "@ragents/host/ragents/product-runtime.js";
import { ragentsProductConfig, ragentsProductConfigDescriptors } from "./config.js";
import { ragentsProductRuntime } from "./runtime.js";

const productProfiles = (): AgentProfile[] => {
  const { agents, catalog, provider } = ragentsProductConfig;
  const models = catalog();
  const profiles = agents.map(({ name, label, model, thinking }) => {
    if (!models.some((entry) => entry.id === model)) {
      throw new Error(`AGENTS.${name}.model: model ${model} is not configured for provider ${provider}; configured model ids: ${models.map((entry) => entry.id).join(", ")}`);
    }
    return {
      driver: "agent" as const, name, description: label ?? name, provider, model,
      thinking: roleThinkingLevel(thinking, `AGENTS.${name}.thinking`, provider, model),
      turnTimeoutMs: 3_600_000, isolateWorkspace: false,
    };
  });
  return [...profiles, ...builtinProfiles.filter((profile) => profile.name === "manual" && !agents.some((agent) => agent.name === profile.name))];
};

const productModels = (): CatalogModel[] =>
  ragentsProductConfig.modelChoice.options.map((model) => ({
    driver: "agent" as const,
    provider: ragentsProductConfig.provider,
    model,
    label: modelLabel(ragentsProductConfig.provider, model),
    thinking: ragentsProductConfig.modelChoice.thinkingOptionsFor(model),
  }));

const ragentsProductPlugin = (root: PluginHost): RAgentsPlugin => ({
  manifest: { id: "ragents.product" },
  register: (host) => {
    const { agents, defaultAgent } = ragentsProductConfig;
    host.provide(productRuntimeToken, ragentsProductRuntime);
    host.config(...ragentsProductConfigDescriptors);
    // The model defaults are checked against the catalog; with a relay it is only available after the fetch on start.
    let store: ProductModelSettingsStore | undefined;
    const settings = (): ProductModelSettingsStore =>
      store ??= new ProductModelSettingsStore(host.storage.profileRoot("model-settings.json"), ragentsProductConfig.modelChoice, productProfiles(), defaultAgent.name);
    host.lifecycle({
      id: "ragents.product.models",
      initialize: async () => {
        await ragentsProductConfig.relay?.load();
        settings();
        const tools = new Set(root.tools.describe().map((tool) => tool.name));
        for (const agent of agents) {
          const unknown = agent.tools?.filter((name) => !tools.has(name));
          if (unknown?.length) throw new Error(`AGENTS.${agent.name}.tools: unknown tools ${unknown.join(", ")}`);
        }
        for (const entry of root.startEntries.describe()) {
          if (entry.action === "script" && typeof entry.agent === "string" && !agents.some((agent) => agent.name === entry.agent))
            throw new Error(`Run script ${entry.id} names unknown agent ${entry.agent}`);
        }
      },
    });
    host.methods(...productModelSettingsMethods(host.manifest.id, { get: () => settings().get(), save: (value) => settings().save(value) }));
    host.clientConfig({ chatSteps: ragentsProductConfig.chatDisplayPolicy });
    host.startOptions(...productStartOptions({
      modelChoice: (agent) => settings().modelChoiceFor(agent),
      preferredThinking: (agent) => settings().thinkingFor(agent),
      systemPrompts: ragentsProductConfig.systemPrompts,
    }));
    host.skills({
      id: "ragents.product.external-skills",
      paths: () => ragentsProductConfig.skills.paths,
    });
    host.profiles({
      id: "ragents.product.profiles",
      models: productModels,
      profiles: () => settings().profiles().map((profile) => profile.driver === "agent" ? {
        ...profile,
        description: `${profile.description} Spawn with profile "agent:${profile.name}" and tools: null for this agent's instructions, tools and capabilities. Use "${profile.name}" alone for its model settings with explicit tools and instructions.`,
      } : profile),
      providers: async () => ragentsProductConfig.relay ? [await ragentsProductConfig.relay.registration()] : [],
    });
    host.startEntries(...ragentsProductConfig.skills.startEntries);
    host.prompts(
      {
        id: "ragents.product.preamble", order: 0,
        render: (context) => context.agent === undefined ? "" : productAgent(ragentsProductRuntime, context.agent).prompt(context),
      },
      systemPromptSelectionPrompt("ragents.product.selected-prompt", 50, ragentsProductConfig.systemPrompts()),
    );
  },
});

export const plugin: PluginModule = {
  requires: ["ragents.workspace"],
  create: ragentsProductPlugin,
};
