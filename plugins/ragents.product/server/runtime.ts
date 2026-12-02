import type { ProductRuntimePolicy } from "@ragents/host/ragents/product-runtime.js";
import { ragentsProductConfig } from "./config.js";

const contract = [
  "General rules:",
  "- Only characters of the German keyboard: as a dash always the simple hyphen -, no em or en dashes, no ellipsis characters, no typographic quotation marks. ... instead of an ellipsis, -> instead of an arrow.",
].join("\n");

const promptComposition = [
  "Declared agents receive their configured prompt and tool-specific instructions.",
  "Explicitly spawned actors keep their own instructions; the primary actor's output goes to the chat.",
  "ActorInputs and the current run state are added separately as turn context.",
  "Actors with workspace tools get the workspace description as the last chapter; the agent runtime adds skills and hooks.",
].join(" ");

export const ragentsProductRuntime = {
  get agents() { return ragentsProductConfig.agents; },
  get defaultAgent() { return ragentsProductConfig.defaultAgent.name; },
  runTitle: "New run",
  ownerHandle: "user",
  ownerDisplayName: "User",
  roleFor: (view, actor) => view.primaryActorId === actor.id ? "primary" : "worker",
  contract: () => contract,
  promptComposition,
  systemPrompts: ragentsProductConfig.systemPrompts,
} satisfies ProductRuntimePolicy;
