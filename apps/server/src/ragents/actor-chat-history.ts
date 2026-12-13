import { addressOf, DomainError, type JournalEvent, type RunView } from "@ragents/engine";
import { applyEvent, type ChatEvent, type Message } from "@schlenkr/quassel/events";
import { ChatTextPositions } from "./chat-text-positions.js";
import { attachmentContentPath } from "../api/contracts.js";
import { actionEventOf, actionResolvedEventOf, journalChatEventsOf } from "./journal-chat-events.js";

export interface ActorConversations {
  revision: number;
  actors: Record<string, Message[]>;
}

const ACTOR_HUES = [212, 158, 28, 283, 350, 190, 95, 320, 55, 245];
const actorToolId = (turnId: string, callId: string): string => JSON.stringify([turnId, callId]);

export function actorChatHistoryOf(view: RunView, events: readonly JournalEvent[]): ActorConversations {
  const actors: Record<string, Message[]> = Object.fromEntries(view.actors.filter((actor) => actor.kind !== "human").map((actor) => [actor.id, []]));
  const actorIndex = new Map(view.actors.map((actor) => [actor.id, actor]));
  const turnIndex = new Map(view.turns.map((turn) => [turn.id, turn]));
  const inputIndex = new Map(view.inputs.map((input) => [input.id, input]));
  const artifactIndex = new Map(view.artifacts.map((artifact) => [artifact.id, artifact]));
  const actionIndex = new Map(view.actions.map((action) => [action.id, action]));
  const colorIndex = new Map(view.actors.filter((actor) => actor.kind === "agent" || actor.kind === "external").map((actor, index) => [actor.id, index]));
  const positions = new ChatTextPositions();
  const actorOf = (id: string) => {
    const actor = actorIndex.get(id);
    if (!actor) throw new DomainError("actor-not-found", `The actor ${id} is missing from the run view.`, 404);
    return actor;
  };
  const colorOf = (id: string) => {
    if (actorOf(id).kind === "script") return "hsl(220 10% 40%)";
    const index = colorIndex.get(id) ?? 0;
    return `hsl(${ACTOR_HUES[index % ACTOR_HUES.length]} 45% 42%)`;
  };
  const interrupted = (turnId: string) =>
    turnIndex.get(turnId)?.toolCalls.filter((call) => call.status === "interrupted").map((call) => call.id) ?? [];
  const turnActorOf = (id: string) => {
    const turn = turnIndex.get(id);
    if (!turn) throw new Error(`The turn ${id} is missing from the run view.`);
    return turn.actorId;
  };
  const interruptingCommands = new Set(events.flatMap((event) =>
    event.type === "turn.interrupted" ? [JSON.stringify([event.commandId, turnActorOf(event.payload.turnId)])] : []));
  const append = (id: string, event: ChatEvent, source: JournalEvent) => {
    const actor = actorOf(id);
    if (actor.kind === "human") throw new DomainError("actor-not-executable", "A human actor has no actor chat.", 400);
    const previous = actors[id];
    const next = applyEvent(previous, event);
    if (next.length > previous.length) {
      const message = next[next.length - 1];
      next[next.length - 1] = { ...message, key: source.eventId, sender: id,
        ...(message.role === "assistant" ? { bubble: { color: colorOf(id), label: `@${addressOf(actor)}`, side: "end" as const } } : {}),
      };
    }
    actors[id] = next;
  };

  for (const event of events) {
    if (event.runId !== view.id) throw new Error("The actor journal belongs to a different run.");
    const cursor = positions.observe(event);
    const at = event.occurredAt;
    switch (event.type) {
      case "actor.input.enqueued": {
        const input = inputIndex.get(event.payload.inputId);
        if (!input) throw new Error(`The input ${event.payload.inputId} is missing from the run view.`);
        if (input.lifecycle.kind === "discarded") break;
        actorOf(input.actorId);
        if (input.presentation === "background") break;
        const fromOwner = input.enqueuedBy === view.ownerId;
        const sender = actorOf(input.enqueuedBy);
        const attachments = input.artifactIds.map((id) => {
          const artifact = artifactIndex.get(id);
          if (!artifact) throw new Error(`The attachment ${id} is missing from the run view.`);
          return { name: artifact.title, mediaType: artifact.mediaType, size: artifact.size,
            url: attachmentContentPath(view.id, id) };
        });
        actors[input.actorId].push({ key: event.eventId, role: fromOwner ? "user" : "assistant", sender: input.enqueuedBy,
          text: input.content, closed: true, at, inputId: input.id, ...(attachments.length ? { attachments } : {}),
          ...(fromOwner ? {} : { bubble: { color: colorOf(input.enqueuedBy),
            label: input.subscriptionId ? "Delivered via subscription" : `Delivered by @${addressOf(sender)}`, side: "start" } }),
        });
        break;
      }
      case "model.output.completed":
      case "model.output.interrupted":
      case "model.reasoning.completed":
      case "tool.call.started":
      case "tool.call.completed":
      case "tool.call.failed":
      case "runtime.output.recorded":
      case "context.compacted":
      case "context.masked":
      case "turn.finished":
      case "turn.restart-recovered":
      case "turn.interrupted": {
        const actorId = turnActorOf(event.payload.turnId);
        for (const mapped of journalChatEventsOf(event, cursor, interrupted, actorToolId)) append(actorId, mapped, event);
        if (event.type === "model.reasoning.completed") append(actorId, { kind: "turn-done" }, event);
        break;
      }
      case "turn.input-steered": {
        const actorId = turnActorOf(event.payload.turnId);
        actors[actorId] = applyEvent(actors[actorId], { kind: "steered", inputId: event.payload.inputId });
        break;
      }
      case "actor.stopped":
        if (interruptingCommands.has(JSON.stringify([event.commandId, event.payload.actorId]))) break;
        for (const mapped of journalChatEventsOf(event, cursor, interrupted, actorToolId)) append(event.payload.actorId, mapped, event);
        break;
      case "action.proposed":
        if (actorOf(event.actorId).kind !== "human") append(event.actorId, actionEventOf(event.payload, at), event);
        break;
      case "action.resolved": {
        const action = actionIndex.get(event.payload.actionId);
        if (!action) throw new Error(`The action ${event.payload.actionId} is missing from the run view.`);
        if (actorOf(action.askedBy).kind !== "human") append(action.askedBy, actionResolvedEventOf(event), event);
        break;
      }
    }
  }
  return { revision: view.revision, actors };
}
