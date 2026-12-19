import React, { useMemo } from "react";
import { cn } from "../../ui";
import { ChatMessages, type Message } from "@schlenkr/quassel";
import { QuasselHost, chatCodeBlocks, useChatTimestampOptions } from "../../chat/QuasselHost";
import type { MessageListProps } from "./message-list-contracts";

const hues = [212, 158, 28, 283, 350, 190, 95, 320, 55, 245];
const senderColor = (sender: string): string => {
  let hash = 0;
  for (const character of sender) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) >>> 0;
  return `hsl(${hues[hash % hues.length]} 45% 42%)`;
};

export function MessageList({ messages, label = "Messages", className, ...props }: MessageListProps) {
  const timestampOptions = useChatTimestampOptions();
  const rendered = useMemo(() => messages.map((message): Message => ({
    key: message.key,
    role: "assistant",
    sender: message.sender,
    text: message.text,
    closed: true,
    at: message.at,
    attachments: message.attachments,
    bubble: { label: message.sender, color: message.color ?? senderColor(message.sender), side: message.side ?? "start" },
  })), [messages]);
  return (
    <section aria-label={label} className={cn("flex h-full min-h-0 w-full min-w-0 flex-col text-foreground", className)} data-slot="message-list">
      <QuasselHost><ChatMessages codeBlockOptions={chatCodeBlocks} timestampOptions={timestampOptions("compact")} {...props} detailMode="off" messages={rendered} /></QuasselHost>
    </section>
  );
}
