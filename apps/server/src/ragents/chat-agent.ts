import { isDeepStrictEqual } from "node:util";
import { firstHandCapabilities, isThinkingLevel, resolveExecution, type AgentActor, type AgentExecution, type CatalogModel, type ModelCatalog, type ModelSelection, type RunState } from "@ragents/engine";
import { storedModel, storedThinking } from "./start-option-state.js";
import type { ProductAgent } from "./product-runtime.js";

export const isChatAgent = (state: RunState, actorId: string): boolean => {
  const actor = state.actors.get(actorId);
  return actor?.kind === "agent" && (state.agent === null
    ? actor.definition === undefined && actorId === state.primaryActorId
    : actor.definition === state.agent && actor.createdBy === state.ownerId);
};

export const selectedAgentTools = (selected: readonly string[] | null, allowed: readonly string[] | null) =>
  selected === null ? allowed : allowed === null ? selected : selected.filter((name) => allowed.includes(name));

export const withAgentLimits = (actor: AgentActor, agent: Pick<ProductAgent, "tools" | "capabilities">): AgentActor => {
  const grants = actor.grants.filter((grant) => agent.capabilities.includes(grant.capability));
  if (agent.tools === null && grants.length === actor.grants.length) return actor;
  return { ...actor, grants, toolNames: selectedAgentTools(actor.toolNames, agent.tools), ...(agent.tools === null ? {} : { exactTools: true }) };
};

const withDeclaredTools = (actor: AgentActor, agent: Pick<ProductAgent, "tools" | "capabilities">): AgentActor => {
  const grants = actor.grants.filter((grant) => agent.capabilities.includes(grant.capability));
  const exactTools = agent.tools === null ? undefined : true;
  if (grants.length === actor.grants.length && isDeepStrictEqual(actor.toolNames, agent.tools) && actor.exactTools === exactTools) return actor;
  const { exactTools: _exactTools, ...rest } = actor;
  return { ...rest, grants, toolNames: agent.tools, ...(exactTools ? { exactTools } : {}) };
};

export const currentAgentEquipment = (
  agents: readonly ProductAgent[],
  defaultAgent: ProductAgent,
  coordinatorTools: (runId: string) => readonly string[] | null,
) => (state: RunState, actor: AgentActor): AgentActor => {
  if (actor.definition === undefined)
    return state.agent === null && actor.id === state.primaryActorId ? withAgentLimits(actor, defaultAgent) : actor;
  const agent = agents.find((entry) => entry.name === actor.definition);
  if (!agent) return actor;
  const hostTools = isChatAgent(state, actor.id) ? coordinatorTools(state.id) : null;
  return withDeclaredTools(actor, { ...agent, tools: selectedAgentTools(hostTools, agent.tools) });
};

export const chatAgentSpawnSettings = async (agent: ProductAgent, tools: readonly string[] | null, displayName: string, execution: AgentExecution) => ({
  definition: agent.name,
  handle: agent.name,
  displayName,
  prompt: await agent.prompt({ agent: agent.name, functions: tools ?? "all" }),
  execution,
  grants: agent.capabilities.map((capability) => ({ capability, scope: { kind: "run" as const }, delegable: !firstHandCapabilities.includes(capability) })),
  toolNames: tools,
  ...(tools === null ? {} : { exactTools: true }),
});

export interface ChatModelChoice {
  readonly model: string | undefined;
  readonly thinking: string | undefined;
}

export const storedModelChoice = (state: RunState | null): ChatModelChoice => ({ model: storedModel(state), thinking: storedThinking(state) });

/** The model of a turn of the starting chat agent: the run's model choice, without one the model from creation. */
export const chatModelSelection = (
  catalog: ModelCatalog & { readonly modelList: readonly CatalogModel[] },
  agent: string,
  choice: ChatModelChoice,
  spawned: ModelSelection,
): ModelSelection => {
  if (!choice.model) return spawned;
  if (choice.model === spawned.model || !catalog.modelList.some((entry) => entry.model === choice.model)) {
    return { ...spawned, model: choice.model, ...(isThinkingLevel(choice.thinking) ? { thinking: choice.thinking } : {}) };
  }
  const execution = resolveExecution(catalog, {
    profile: agent,
    model: choice.model,
    ...(isThinkingLevel(choice.thinking) ? { thinking: choice.thinking } : {}),
  }, agent, catalog.modelList);
  if (execution.driver.kind !== "agent") throw new Error(`The agent profile ${agent} has no model runtime`);
  return execution.driver.config;
};
