import type { JournalEvent } from "@ragents/engine";
import type { ChatEvent, ChatTextCursor } from "@schlenkr/quassel/events";

type ActionPayload = Extract<JournalEvent, { type: "action.proposed" }>["payload"];

export const actionEventOf = (action: ActionPayload, at: string, asker?: string): ChatEvent => ({
  kind: "action",
  actionId: action.actionId,
  owner: action.owner,
  text: asker ? `${asker}: ${action.title}` : action.title,
  payload: action.payload,
  at,
});

export const actionResolvedEventOf = (event: Extract<JournalEvent, { type: "action.resolved" }>): ChatEvent => ({
  kind: "action-resolved",
  actionId: event.payload.actionId,
  status: event.payload.decision,
  result: event.payload.result,
});

/** The calls a turn end left open; the run view keeps them as interrupted. */
export type InterruptedToolCalls = (turnId: string) => readonly string[];

const closedBy = (turnId: string, reason: string, interrupted: InterruptedToolCalls, toolId: (turnId: string, callId: string) => string): ChatEvent[] =>
  interrupted(turnId).map((callId) => ({ kind: "tool-result", id: toolId(turnId, callId), result: reason, isError: true }));

export const journalChatEventsOf = (
  event: JournalEvent,
  cursor: ChatTextCursor | undefined,
  interrupted: InterruptedToolCalls,
  toolId: (turnId: string, callId: string) => string = (_turnId, callId) => callId,
): ChatEvent[] => {
  const at = event.occurredAt;
  switch (event.type) {
    case "model.output.completed":
    case "model.output.interrupted":
      if (!cursor) throw new Error("The journal position of the response text is missing.");
      return [{ kind: "text", delta: event.payload.text, at, cursor }];
    case "model.reasoning.completed":
      return [{ kind: "thinking", delta: event.payload.text, at }];
    case "runtime.output.recorded":
      return [{ kind: "system", text: event.payload.text, at, ...(event.payload.isError ? { tone: "error" } : {}) }];
    case "tool.call.started":
      return [{ kind: "tool", id: toolId(event.payload.turnId, event.payload.toolCallId), name: event.payload.name,
        arguments: JSON.stringify(event.payload.input), at }];
    case "tool.call.completed":
      return [{ kind: "tool-result", id: toolId(event.payload.turnId, event.payload.toolCallId),
        result: typeof event.payload.output === "string" ? event.payload.output : JSON.stringify(event.payload.output ?? {}), isError: false }];
    case "tool.call.failed":
      return [{ kind: "tool-result", id: toolId(event.payload.turnId, event.payload.toolCallId), result: event.payload.error, isError: true }];
    case "turn.finished":
      return [
        ...event.payload.outcome === "failed" ? closedBy(event.payload.turnId, event.payload.reason, interrupted, toolId) : [],
        { kind: "turn-done" },
      ];
    case "turn.interrupted":
      return [
        ...closedBy(event.payload.turnId, event.payload.reason, interrupted, toolId),
        { kind: "system", text: event.payload.reason, at, ...(event.payload.cause === "error" ? { tone: "error" } : {}) },
        { kind: "turn-done" },
      ];
    case "turn.restart-recovered":
      return [{ kind: "system", text: event.payload.reason, at, ...(event.payload.outcome === "unavailable" ? { tone: "error" } : {}) }];
    case "actor.stopped":
      return [{ kind: "system", text: event.payload.reason, at, ...(event.payload.cause === "error" ? { tone: "error" } : {}) }];
    case "context.compacted":
      if (event.payload.reason === "instructions-changed")
        return [{ kind: "system", text: "Model context compacted because the instructions changed. Earlier messages have been summarized under the current instructions.", at }];
      return [{ kind: "system", text: `Model context compacted: the model now sees the history before this point (about ${event.payload.tokensBefore} tokens) only as a summary.`, at }];
    case "context.masked": {
      const count = event.payload.masks.length;
      return [{ kind: "system", text: `Model context masked: the model now sees ${count} earlier tool result${count === 1 ? "" : "s"} only as one-line references it can restore (about ${event.payload.tokensBefore} tokens before, ${event.payload.tokensAfter} after).`, at }];
    }
    default:
      return [];
  }
};
