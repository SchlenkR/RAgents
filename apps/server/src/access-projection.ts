import { emptyUsage, type AccessContext, type AccessProjectionRegistry, type PluginHost, type RunView } from "@ragents/engine";
import type { Message } from "@schlenkr/quassel/events";
import type { RunChatEvent as ChatEvent } from "./chat-context.js";
import type { ActorConversations } from "./ragents/actor-chat-history.js";

/** Each plugin shows its own plugin states and plugin events through its access projection (docs/spec/plugins.md, registrations of the PluginHost). */
export const accessibleRunView = (view: RunView, access: AccessContext, projections: AccessProjectionRegistry): RunView => {
  const pluginStates = view.pluginStates.flatMap((entry) => {
    const state = projections.state(entry, access);
    return state ? [state] : [];
  });
  if (access.can("runs.inspect")) return pluginStates.length === view.pluginStates.length ? view : { ...view, pluginStates };
  return {
    ...view,
    actors: view.actors.map((actor) => actor.kind === "human" ? { ...actor, grants: [] } : {
      ...actor,
      ...(actor.kind === "agent" || actor.kind === "external" ? { prompt: "" } : {}),
      execution: {
        driver: actor.execution.driver.kind === "agent" ? { kind: "agent", config: { provider: "", model: "" } } : actor.execution.driver,
        workspacePath: null,
        turnTimeoutMs: null,
      },
      grants: [],
      toolNames: [],
      openedToolNames: [],
      usage: emptyUsage(),
      lifecycle: actor.lifecycle.kind === "stopped" ? { ...actor.lifecycle, reason: "Stopped" } : actor.lifecycle,
    }),
    inputs: view.inputs.map((input) => ({ ...input, content: input.enqueuedBy === view.ownerId && input.presentation !== "background" ? input.content : "",
      lifecycle: input.lifecycle.kind === "discarded" ? { ...input.lifecycle, reason: "Discarded" } : input.lifecycle,
    })),
    turns: view.turns.map((turn) => ({ ...turn, usage: emptyUsage(), toolCalls: [], reason: turn.reason ? "Processing was stopped." : null })),
    subscriptions: [],
    pluginStates,
  };
};

const stepNameOf = (toolName: string, access: AccessContext, plugins: Pick<PluginHost, "tools">): string =>
  access.can("runs.steps") ? plugins.tools.labelOf(toolName) ?? toolName : "";

export const accessibleChatEvent = (event: ChatEvent, access: AccessContext, plugins: Pick<PluginHost, "accessProjections" | "tools">): ChatEvent | undefined => {
  if (event.kind === "plugin") return plugins.accessProjections.chatEvent(event.pluginId, event, access);
  if (access.can("runs.inspect")) return event;
  if (event.kind === "status" && event.startup?.status === "failed") return {
    ...event,
    startup: { status: "failed", message: "The start could not be completed. Please contact the person responsible." },
  };
  const trace = access.can("runs.trace");
  if (event.kind === "thinking") return trace ? event : { kind: "thinking", delta: "", at: event.at };
  if (event.kind === "tool") return trace ? event : { kind: "tool", id: event.id, name: stepNameOf(event.name, access, plugins), arguments: "", at: event.at };
  if (event.kind === "tool-result") return trace ? event : { kind: "tool-result", id: event.id, result: "", isError: event.isError };
  if (event.kind === "system" && event.systemKind === "copied") return event;
  if (event.kind === "system") return { ...event, text: "Processing notice. If you have questions, contact the responsible agent." };
  return event;
};

const chatVisibility = (plugins: PluginHost, access: AccessContext) => {
  const { plugins: entries } = plugins.publicProfile(access);
  const hideThinking = entries.some(({ config }) => {
    const steps = config?.chatSteps;
    return typeof steps === "object" && steps !== null && "thinkingVisible" in steps && steps.thinkingVisible === false;
  });
  const inspect = access.can("runs.inspect");
  const trace = access.can("runs.trace");
  const names = inspect || trace ? [] : entries.flatMap(({ config }) =>
    Array.isArray(config?.hiddenToolNames) ? config.hiddenToolNames.filter((name): name is string => typeof name === "string") : []);
  return { inspect, trace, stepName: (toolName: string) => stepNameOf(toolName, access, plugins), hideThinking, hiddenTools: names.length ? new Set(names) : undefined };
};

export const chatEventProjection = (access: AccessContext, plugins: PluginHost) => {
  const { hideThinking, hiddenTools } = chatVisibility(plugins, access);
  const calls = new Set<string>();
  return (event: ChatEvent) => {
    if (hideThinking && event.kind === "thinking") return undefined;
    if (hiddenTools) {
      if (event.kind === "reset" || event.kind === "turn-done") calls.clear();
      if (event.kind === "tool" && hiddenTools.has(event.name)) {
        calls.add(event.id);
        return undefined;
      }
      if (event.kind === "tool-result" && calls.delete(event.id)) return undefined;
    }
    return accessibleChatEvent(event, access, plugins);
  };
};

const visibleMessage = (message: Message, actorId: string, { inspect, trace, stepName, hideThinking, hiddenTools }: ReturnType<typeof chatVisibility>): Message[] => {
  if (hideThinking && message.role === "thinking") return [];
  if (inspect) return [message];
  if (message.tool && hiddenTools?.has(message.tool.name)) return [];
  if (message.role === "system" || message.role === "assistant" && message.sender !== actorId) return [];
  if (trace && (message.role === "thinking" || message.role === "tool")) return [message];
  if (message.role === "thinking") return [{ key: message.key, role: "thinking", sender: message.sender, text: "", closed: message.closed, at: message.at }];
  if (message.role === "tool") return [{
    key: message.key, role: "tool", sender: message.sender, text: "", closed: message.closed, at: message.at,
    ...(message.tool ? { tool: {
      id: message.tool.id, name: stepName(message.tool.name), arguments: "",
      ...(message.tool.result === undefined ? {} : { result: "" }),
      ...(message.tool.isError === undefined ? {} : { isError: message.tool.isError }),
    } } : {}),
  }];
  return [message];
};

export const accessibleActorConversations = (history: ActorConversations, access: AccessContext, plugins: PluginHost): ActorConversations => {
  const visibility = chatVisibility(plugins, access);
  if (visibility.inspect && !visibility.hideThinking) return history;
  return {
    revision: history.revision,
    actors: Object.fromEntries(Object.entries(history.actors).map(([id, messages]) => [id, messages.flatMap((message) => visibleMessage(message, id, visibility))])),
  };
};
