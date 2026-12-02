import { capabilityNames } from "@ragents/engine";
import type { ProductRuntimePolicy } from "../../src/ragents/product-runtime.ts";

export const chatProduct = (name: string, {
  label = "Coordinator", prompt = "", runTitle = "New run", ownerHandle = "owner", ownerDisplayName = "Owner",
} = {}): ProductRuntimePolicy => ({
  defaultAgent: name,
  agents: [{ name, label, prompt: () => prompt, tools: null, capabilities: capabilityNames }],
  runTitle, ownerHandle, ownerDisplayName,
  roleFor: (view, actor) => actor.id === view.primaryActorId ? "primary" : "worker",
  contract: () => "",
  promptComposition: "",
  systemPrompts: () => ({ mode: "fixed", options: [], defaultIds: [], shareDefault: false }),
});
