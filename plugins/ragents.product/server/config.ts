import { configuredAgents } from "./agents.js";
import { chatDisplayEnvDescriptors, chatDisplayPolicyFromEnvironment } from "@ragents/host/plugin-support/chat-display-policy.js";
import { providerCatalog, modelChoiceEnvDescriptors, modelChoiceFromEnvironment } from "@ragents/host/plugin-support/model-choice.js";
import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import { folderSystemPrompts, pluginFolder } from "@ragents/host/plugin-support/plugin-folder.js";
import { createRelayCatalog, RELAY_PROVIDER, type RelayCatalog } from "@ragents/host/plugin-support/product-relay.js";
import { skillEnvDescriptors, skillsFromEnvironment } from "@ragents/host/plugin-support/skills.js";
import {
  lazySystemPromptCatalog,
  systemPromptEnvDescriptors,
} from "@ragents/host/plugin-support/system-prompts.js";

export const ragentsProductConfigDescriptors = [
  { key: "AGENT_PROVIDER", source: "environment" },
  { key: "AGENTS", source: "environment" },
  { key: "DEFAULT_AGENT", source: "environment" },
  { key: "RELAY_URL", source: "environment" },
  { key: "RELAY_TOKEN", source: "environment", secret: true },
  ...chatDisplayEnvDescriptors,
  ...skillEnvDescriptors,
  ...modelChoiceEnvDescriptors,
  ...systemPromptEnvDescriptors,
] as const;

const env = declaredEnvironment("ragents.product", ragentsProductConfigDescriptors);
const removedKeys = ["SYSTEM_PROMPT_PATH", "SYSTEM_PROMPT_SUFFIX_PATH", "AGENT_TOOLS", "AGENT_MODEL", "AGENT_THINKING", "AGENT_COORDINATOR_MODEL", "AGENT_COORDINATOR_THINKING", "CHAT_STEPS_MODE_COORDINATOR"] as const;
const removedDescriptors = removedKeys.map((key) => ({ key, source: "environment" }) as const);
const removedSections = ["ragents.product", "host"].map((section) => declaredEnvironment(section, removedDescriptors));
const isSet = (key: typeof removedKeys[number]): boolean => removedSections.some((section) => section.optional(key) !== undefined);

for (const key of removedKeys.filter((name) => name !== "CHAT_STEPS_MODE_COORDINATOR")) {
  if (isSet(key)) throw new Error(`${key} was removed; declare AGENTS and DEFAULT_AGENT in the product section`);
}
if (isSet("CHAT_STEPS_MODE_COORDINATOR"))
  throw new Error("CHAT_STEPS_MODE_COORDINATOR was removed; use CHAT_STEPS_MODE_PRIMARY for the primary chat display");

const readDefinitions = () => {
  const agents = configuredAgents(env.required("AGENTS"));
  const name = env.required("DEFAULT_AGENT");
  const defaultAgent = agents.find((agent) => agent.name === name);
  if (!defaultAgent) throw new Error(`DEFAULT_AGENT: unknown agent ${name}; declared agents: ${agents.map((agent) => agent.name).join(", ") || "none"}`);
  return { agents, defaultAgent };
};

let definitions: ReturnType<typeof readDefinitions> | undefined;
const definitionsForProfile = () => definitions ??= readDefinitions();
const provider = env.value("AGENT_PROVIDER", "openrouter");

// With AGENT_PROVIDER "relay", catalog and model access come from another RAgents server.
const relay: RelayCatalog | undefined = provider === RELAY_PROVIDER
  ? createRelayCatalog({ url: env.required("RELAY_URL"), token: env.required("RELAY_TOKEN") })
  : undefined;

const catalog = relay?.models ?? providerCatalog(provider);
export const ragentsProductConfig = Object.freeze({
  provider,
  relay,
  get agents() { return definitionsForProfile().agents; },
  get defaultAgent() { return definitionsForProfile().defaultAgent; },
  catalog,
  chatDisplayPolicy: chatDisplayPolicyFromEnvironment(env, { selectable: true }),
  skills: skillsFromEnvironment(env, "ragents.file"),
  modelChoice: modelChoiceFromEnvironment(env, {
    provider,
    selectable: true,
    defaultModel: () => definitionsForProfile().defaultAgent.model,
    catalog,
  }),
  systemPrompts: lazySystemPromptCatalog(env, () => folderSystemPrompts(pluginFolder("ragents.product"))),
});
