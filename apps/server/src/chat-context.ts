import type { ChatEvent, Message } from "@schlenkr/quassel/events";

interface SystemMarker {
  systemKind?: "stopped" | "continued" | "trigger" | "copied";
}

export type RunChatEvent = ChatEvent & SystemMarker;
export type RunChatMessage = Message & SystemMarker;

export interface ChatUserLocation {
  page: "home" | "overview" | "run";
  runId: string | null;
  tab: string | null;
  selection: { type: string; id: string } | null;
}
