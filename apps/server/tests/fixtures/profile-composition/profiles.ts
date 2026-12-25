export interface CompositionFixture {
  product: { id: string; title: string };
  plugins: readonly string[];
}

export const showcaseFixture: CompositionFixture = {
  product: { id: "test-showcase", title: "Showcase composition fixture" },
  plugins: [
    "ragents.orchestration", "ragents.workspace", "ragents.product", "ragents.overseer",
    "ragents.activity", "ragents.processes", "ragents.documents", "ragents.browser", "ragents.ask", "ragents.todo",
    "ragents.watch", "ragents.actor-programs", "ragents.global-apps", "ragents.reference",
    "ragents.lsp-roslyn", "ragents.lsp-fsharp", "ragents.lsp-typescript",
  ],
};

export const minimalFixture: CompositionFixture = {
  product: { id: "test-minimal", title: "Minimal composition fixture" },
  plugins: ["ragents.orchestration", "ragents.workspace", "ragents.product", "ragents.documents", "ragents.ask", "ragents.todo"],
};

export const modelProviderEnvironment: Readonly<Record<string, string>> = {
  RAGENTS__HOST__MODEL_PROVIDERS: JSON.stringify([{ id: "openrouter", baseUrl: "https://models.invalid/v1", apiKey: { kind: "environment", name: "TEST_MODEL_KEY" },
    models: [
      { id: "z-ai/glm-5.3", contextWindow: 1_048_576, maxTokens: 131_072, reasoning: true, input: ["text", "image"], thinkingLevelMap: { off: null, minimal: null, medium: null } },
      { id: "z-ai/glm-5.3-flash", contextWindow: 1_048_576, maxTokens: 131_072, reasoning: true, input: ["text"], thinkingLevelMap: { off: null, minimal: null, medium: null } },
    ] }]),
  TEST_MODEL_KEY: "test-key",
  RAGENTS__HOST__TITLE_MODEL: "",
};

export const compositionEnvironment: Readonly<Record<string, string | undefined>> = {
  ...modelProviderEnvironment,
  PRODUCT_PROFILE: "test-composition",
  PRODUCT_ID: "test-composition",
  PRODUCT_TITLE: "Composition fixture",
  RAGENTS__PRODUCT__AGENT_PROVIDER: "openrouter",
  RAGENTS__PRODUCT__DEFAULT_AGENT: "coordinator",
  RAGENTS__PRODUCT__AGENTS: JSON.stringify({
    coordinator: { label: "Coordinator", promptPath: "plugin:ragents.product/preamble.hbs", tools: null, model: "z-ai/glm-5.3-flash", thinking: "low", capabilities: "*" },
    relay: { label: "Relay", prompt: "", tools: null, model: "z-ai/glm-5.3-flash", thinking: "low", capabilities: "*" },
    standard: { label: "Standard", prompt: "", tools: null, model: "z-ai/glm-5.3", thinking: "high", capabilities: "*" },
  }),
  RAGENTS__PRODUCT__AGENT_MODELS: undefined,
  RAGENTS__PRODUCT__AGENT_MODEL_REASONING: undefined,
  RAGENTS__PRODUCT__MODEL_SELECTABLE: undefined,
  ACCESS_TOKEN: undefined,
  RAGENTS__PRODUCT__SYSTEM_PROMPTS_DIR: undefined,
  RAGENTS__PRODUCT__SYSTEM_PROMPT_MODE: undefined,
  RAGENTS__PRODUCT__SYSTEM_PROMPT_DEFAULT: undefined,
  RAGENTS__PRODUCT__SYSTEM_PROMPT_SHARE_DEFAULT: undefined,
  RAGENTS__PRODUCT__SKILLS_DIR: undefined,
  RAGENTS__DOCUMENTS__DOCUMENTS_DIR: undefined,
  RAGENTS__BROWSER__BROWSER_EXECUTABLE_PATH: undefined,
};
