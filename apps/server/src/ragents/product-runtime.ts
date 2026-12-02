import { DomainError, serviceToken } from "@ragents/engine";
import type { SystemPromptCatalog } from "../plugin-support/system-prompts.js";
import type { ProductAgent } from "./product-agent.js";

export type { ProductAgent } from "./product-agent.js";

export type ActorRole = "primary" | "worker";

export interface ActorRoleView {
  primaryActorId: string | null;
}

export interface ProductActor {
  id: string;
}

export interface ProductRuntimePolicy {
  defaultAgent: string;
  agents: readonly ProductAgent[];
  runTitle: string;
  ownerHandle: string;
  ownerDisplayName: string;
  roleFor: (view: ActorRoleView, actor: ProductActor) => ActorRole;
  contract: (role: ActorRole) => string;
  promptComposition: string;
  systemPrompts: () => SystemPromptCatalog;
}

export const productAgent = (product: Pick<ProductRuntimePolicy, "agents">, name: string): ProductAgent => {
  const agent = product.agents.find((entry) => entry.name === name);
  if (!agent) throw new DomainError("agent-unknown", `Unknown agent ${name}. Declared agents: ${product.agents.map((entry) => entry.name).join(", ")}.`, 400);
  return agent;
};

export const productRuntimeToken = serviceToken<ProductRuntimePolicy>("ragents.product-runtime");
