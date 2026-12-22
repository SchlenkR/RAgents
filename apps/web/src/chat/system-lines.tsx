import { applyEvent } from "@schlenkr/quassel/events";
import { CopyIcon, PlayIcon, SquareIcon, ZapIcon } from "lucide-react";
import type { RunChatEvent, RunChatMessage } from "../../../server/src/chat-context";

const systemIcons = { stopped: SquareIcon, continued: PlayIcon, trigger: ZapIcon, copied: CopyIcon };

export function renderSystemIcon(message: RunChatMessage) {
  const Icon = message.systemKind && systemIcons[message.systemKind];
  return Icon ? <Icon size={12} /> : undefined;
}

export const applyEvents = (messages: RunChatMessage[], events: RunChatEvent[]) => events.reduce<RunChatMessage[]>((previous, event) => {
  const next: RunChatMessage[] = applyEvent(previous, event);
  if (event.kind === "system" && event.systemKind)
    next[next.length - 1] = { ...next[next.length - 1]!, systemKind: event.systemKind };
  return next;
}, messages);
