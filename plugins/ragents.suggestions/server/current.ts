import { Value } from "typebox/value";
import type { JournalEvent, Orchestration, RunState } from "@ragents/engine";
import { suggestionsContracts } from "../contract.js";
import { SUGGEST_REPLIES } from "./suggest-tool.js";

const answersLatestMessage = (state: RunState, turnId: string): boolean => {
  if (state.turns.get(turnId)?.actorId !== state.primaryActorId) return false;
  // Inputs retain their enqueue order even when claimed as steering.
  let answered = false;
  for (const input of state.inputs.values()) {
    if (input.lifecycle.kind === "claimed" && input.lifecycle.turnId === turnId) answered = true;
    else if (input.origin === "human") answered = false;
  }
  return answered;
};

const finalReplies = (events: Iterable<JournalEvent>, turnId: string): string[] => {
  let callId: string | undefined;
  for (const event of events) {
    if (!("turnId" in event.payload) || event.payload.turnId !== turnId) continue;
    if (event.type === "model.step.completed" || event.type === "turn.started" || event.type === "turn.input-steered") break;
    if (event.type === "model.tool-result.presented" && callId === undefined) {
      if (event.payload.isError || event.payload.toolName !== SUGGEST_REPLIES) break;
      callId = event.payload.toolCallId;
    }
    if (event.type === "tool.call.started" && event.payload.toolCallId === callId && event.payload.name === SUGGEST_REPLIES) {
      const { input } = event.payload;
      return Value.Check(suggestionsContracts.current.result, input) ? input.suggestions.map((reply) => reply.trim()) : [];
    }
  }
  return [];
};

export const currentSuggestions = (runtime: Orchestration, runId: string): string[] => {
  const events = runtime.recentEvents(runId);
  for (const event of events) {
    if (event.type === "actor.input.enqueued" && event.payload.origin === "human") break;
    if (event.type === "turn.started" || event.type === "turn.interrupted" || event.type === "run.primary-actor-selected" || event.type === "run.stopped") break;
    if (event.type === "model.step.completed" || event.type === "model.input.presented") {
      if (runtime.select(runId, (state) => state.primaryActorId === event.actorId)) break;
    }
    if (event.type === "turn.finished") {
      if (event.payload.outcome !== "completed") break;
      const { turnId } = event.payload;
      const replies = finalReplies(events, turnId);
      return replies.length > 0 && runtime.select(runId, (state) => answersLatestMessage(state, turnId)) ? replies : [];
    }
  }
  return [];
};
