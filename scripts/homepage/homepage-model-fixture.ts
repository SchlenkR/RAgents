import { env, type ProfileModelProvider } from "../../apps/server/src/config-definition.js";

const providers = [{
  id: "reference",
  baseUrl: "https://models.example.invalid/v1",
  apiKey: env("REFERENCE_MODEL_KEY"),
  models: [
    { id: "reference-agent", contextWindow: 262_144, maxTokens: 32_768, reasoning: true, input: ["text", "image", "video", "file", "audio"] },
    { id: "reference-coordinator", contextWindow: 262_144, maxTokens: 32_768, reasoning: true, input: ["text", "image", "video", "file", "audio"] },
  ],
}] as const satisfies readonly ProfileModelProvider[];

export const referenceModelEnvironment = {
  RAGENTS__PRODUCT__AGENT_PROVIDER: "reference",
  RAGENTS__PRODUCT__DEFAULT_AGENT: "coordinator",
  RAGENTS__PRODUCT__AGENTS: JSON.stringify({
    coordinator: { label: "Coordinator", promptPath: "plugin:ragents.product/preamble.hbs", tools: null, model: "reference-coordinator", capabilities: "*" },
    relay: { label: "Relay", prompt: "", tools: null, model: "reference-coordinator", capabilities: "*" },
    standard: { label: "Standard", prompt: "", tools: null, model: "reference-agent", capabilities: "*" },
  }),
  RAGENTS__HOST__MODEL_PROVIDERS: JSON.stringify(providers),
  REFERENCE_MODEL_KEY: "documentation-only",
} as const;
