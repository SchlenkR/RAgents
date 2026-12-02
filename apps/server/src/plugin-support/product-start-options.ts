import { Type } from "typebox";
import { DomainError, isThinkingLevel, type StartOptionContribution, type ThinkingLevel } from "@ragents/engine";
import { displayProvider } from "./model-aliases.js";
import type { ModelChoice } from "./model-choice.js";
import type { SystemPromptCatalog } from "./system-prompts.js";
import { modelStartOptionId, systemPromptStartOptionId } from "../ragents/start-option-state.js";
import { restartStartOptionId } from "./start-options-contract.js";

export interface ModelStartOptionValue {
  model: string;
  thinking?: ThinkingLevel;
}

export interface SystemPromptStartOptionValue {
  promptIds: readonly string[];
  shareWithAgents: boolean;
}

const modelSchema = Type.Object({
  model: Type.String({ minLength: 1 }),
  thinking: Type.Optional(Type.String({ minLength: 1 })),
}, { additionalProperties: false });

const systemPromptSchema = Type.Object({
  promptIds: Type.Array(Type.String({ minLength: 1 })),
  shareWithAgents: Type.Boolean(),
}, { additionalProperties: false });

type ModelChoiceSource = ModelChoice | ((agent?: string) => ModelChoice);
type ThinkingSource = ThinkingLevel | ((agent?: string) => ThinkingLevel);

export const modelStartOption = (source: ModelChoiceSource, preferredThinking: ThinkingSource): StartOptionContribution => {
  const choiceFor = (agent?: string) => typeof source === "function" ? source(agent) : source;
  const thinkingFor = (agent?: string) => typeof preferredThinking === "function" ? preferredThinking(agent) : preferredThinking;
  const resolved = (choice: ModelChoice, model: string, wanted: string | undefined, agent?: string): ModelStartOptionValue => {
    if (!choice.options.includes(model)) {
      throw new DomainError("model-unknown", `The model ${model} is not available for selection.`, 404);
    }
    const allowed = choice.thinkingOptionsFor(model);
    if (wanted !== undefined) {
      if (!isThinkingLevel(wanted) || !allowed.includes(wanted)) {
        throw new DomainError(
          "thinking-unknown",
          `The reasoning ${wanted} is not available for this model (valid: ${allowed.join(", ")}).`,
          400,
        );
      }
      return { model, thinking: wanted };
    }
    const defaultThinking = thinkingFor(agent);
    const preferred = model === choice.defaultModel ? defaultThinking : choice.defaultThinkingFor?.(model) ?? defaultThinking;
    const thinking = allowed.includes(preferred) ? preferred : allowed[0];
    return thinking ? { model, thinking } : { model };
  };
  return {
    id: modelStartOptionId,
    schema: modelSchema,
    rights: ["runs.inspect"],
    changeable: true,
    selectable: () => choiceFor().selectable,
    defaultValue: (context) => {
      const agent = context?.agent;
      const choice = choiceFor(agent);
      const model = choice.defaultModel;
      const thinking = thinkingFor(agent);
      return choice.thinkingOptionsFor(null).length === 0 ? { model, thinking } : { ...resolved(choice, model, undefined, agent) };
    },
    accept: (value, context) => {
      const { model, thinking } = value as unknown as ModelStartOptionValue;
      return { ...resolved(choiceFor(context?.agent), model, thinking, context?.agent) };
    },
    describe: (value, context) => {
      const choice = choiceFor(context?.agent);
      const { model } = value as unknown as ModelStartOptionValue;
      return {
        kind: "model",
        provider: displayProvider(choice.provider),
        options: [...choice.options],
        thinkingOptions: choice.options.includes(model) ? [...choice.thinkingOptionsFor(model)] : [],
      };
    },
  };
};

export const systemPromptStartOption = (catalog: () => SystemPromptCatalog): StartOptionContribution => ({
  id: systemPromptStartOptionId,
  schema: systemPromptSchema,
  rights: ["runs.inspect"],
  selectable: () => catalog().mode === "selectable" && catalog().options.length > 0,
  defaultValue: () => ({ promptIds: [...catalog().defaultIds], shareWithAgents: catalog().shareDefault }),
  accept: (value) => {
    const { promptIds, shareWithAgents } = value as unknown as SystemPromptStartOptionValue;
    const current = catalog();
    for (const promptId of promptIds) {
      if (!current.options.some((option) => option.id === promptId)) {
        throw new DomainError("prompt-unknown", `The system prompt ${promptId} is not configured.`, 404);
      }
    }
    const duplicate = promptIds.find((id, index) => promptIds.indexOf(id) !== index);
    if (duplicate) throw new DomainError("prompt-duplicate", `The system prompt ${duplicate} is listed twice.`, 400);
    return { promptIds: [...promptIds], shareWithAgents };
  },
  describe: () => {
    const current = catalog();
    return {
      kind: "system-prompt",
      mode: current.mode,
      options: current.options.map((option) => ({ id: option.id, label: option.label, text: option.text })),
    };
  },
});

export interface ProductStartOptionSources {
  modelChoice: ModelChoiceSource;
  preferredThinking: ThinkingSource;
  systemPrompts: () => SystemPromptCatalog;
}

export const productStartOptions = (sources: ProductStartOptionSources): StartOptionContribution[] => [
  ...(sources.systemPrompts().options.length > 0 ? [systemPromptStartOption(sources.systemPrompts)] : []),
  modelStartOption(sources.modelChoice, sources.preferredThinking),
  {
    id: restartStartOptionId,
    schema: Type.Union([Type.Literal("on"), Type.Literal("off")]),
    selectable: () => true,
    changeable: true,
    defaultValue: () => "on",
    accept: (value) => value,
    describe: () => ({ kind: "choice", label: "After restart", options: [
      { value: "on", label: "Continue" },
      { value: "off", label: "Stay interrupted" },
    ] }),
  },
];
