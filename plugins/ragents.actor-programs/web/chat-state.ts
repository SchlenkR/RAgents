import { actorByHandle } from "@ragents/engine/src/http/contracts";
import type { SessionContext } from "@ragents/web/PluginRegistry";
import type { ChatSnapshot } from "@ragents/web/actor-programs/client-ui/contracts";
import { actorChatMessages } from "@ragents/web/actor-conversation";
import { actorAddress, runViewFrom } from "@ragents/web/run-view";
import { programChatNotice } from "@ragents/web/chat/chat-target";

export const resolveChatActor = (session: SessionContext, target: string) => {
  const view = runViewFrom(session.runView);
  if (!view || view.id !== session.session.id) throw new Error("The run view for this chat is not available yet");
  const actor = target === "primary"
    ? view.actors.find((entry) => entry.id === view.primaryActorId)
    : actorByHandle(view.actors, target);
  if (!actor || actor.kind === "human") {
    const names = view.actors.filter((entry) => entry.kind !== "human").map((entry) => `@${actorAddress(entry)}`).join(", ");
    throw new Error(`The chat target is not available. Allowed are primary and: ${names || "no actors yet"}`);
  }
  return { view, actor };
};

export const chatSnapshotOf = (session: SessionContext, target: string): ChatSnapshot => {
  try {
    const { view, actor } = resolveChatActor(session, target);
    const primary = actor.id === view.primaryActorId;
    const error = actor.kind === "script" ? programChatNotice : session.conversationError ?? (!session.connected
      ? "The connection to the run is interrupted"
      : actor.lifecycle?.kind === "stopped" ? `@${actorAddress(actor)} stopped: ${actor.lifecycle.reason}. It accepts no input until it is restarted` : undefined);
    return {
      owner: actor.id,
      messages: actorChatMessages(view, actor, session.messages, session.actorConversations?.[actor.id]),
      running: primary ? session.running : actor.lifecycle?.kind === "running",
      ...(session.suggestions && { suggestions: session.suggestions }),
      ...(actor.kind === "script" ? { readOnly: true } : {}),
      ...(error ? { error } : {}),
    };
  } catch (error) {
    return { messages: [], running: false, error: error instanceof Error ? error.message : String(error) };
  }
};
