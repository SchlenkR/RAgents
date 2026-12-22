import type { JournalEvent } from "@ragents/engine";

/** The note of a copy for an agent that has read nothing since; the events come from the newest back, and an agent without inherited context needs no note. */
export const unreadForkNote = (recentEvents: Iterable<JournalEvent>, actorId: string): string => {
  const notes: string[] = [];
  for (const event of recentEvents) {
    if (event.type === "model.input.presented" && event.actorId === actorId) return notes.reverse().join("\n\n");
    if (event.type === "run.forked" && event.payload.note !== undefined) notes.push(event.payload.note);
  }
  return "";
};
