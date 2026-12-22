import { useCallback, useSyncExternalStore, type ComponentProps } from "react";
import { cn } from "../../ui";
import { ChatPanel, ChatMessages as QuasselChatMessages, ChatInputToolbar, Markdown as QuasselMarkdown } from "@schlenkr/quassel";
import { QuasselHost, chatBubbles, chatCodeBlocks, useChatTimestampOptions } from "../../chat/QuasselHost";
import type { ActorChatProps, ChatAttachmentInput, ChatConnection, ChatInputProps, ChatProps, ControlledChatProps } from "./contracts";

export * from "../../ui";
export { FilePicker } from "./FilePicker";
export { Form } from "./Form";
export { AppLayout, Stack, Grid } from "./Layout";
export { DataTable } from "./DataTable";
export { TaskProgress, DocumentViewer, DiffViewer } from "./Viewers";
export { MessageList } from "./MessageList";
export { FlowDiagram } from "./FlowDiagram";
export { WorkflowDiagram } from "./WorkflowDiagram";

const appChat = (): ChatConnection => {
  const bridge = (globalThis as typeof globalThis & { __ragentsAppContext?: { chat: ChatConnection } }).__ragentsAppContext;
  if (!bridge) throw new Error("The actor view host bridge is missing.");
  return bridge.chat;
};

const emptyMessages: never[] = [];

const chatDisplay = "flex h-full min-h-0 w-full min-w-0 flex-col text-foreground";

function ChatMessages(props: ComponentProps<typeof QuasselChatMessages>) {
  const timestampOptions = useChatTimestampOptions();
  return <QuasselHost><QuasselChatMessages bubbleOptions={chatBubbles} codeBlockOptions={chatCodeBlocks} timestampOptions={timestampOptions("compact")} {...props} /></QuasselHost>;
}

function Markdown(props: ComponentProps<typeof QuasselMarkdown>) {
  return <QuasselHost><div data-slot="markdown"><QuasselMarkdown {...props} /></div></QuasselHost>;
}

function ChatInput({ onSend, placeholder, ...props }: ChatInputProps) {
  return <QuasselHost><ChatInputToolbar {...props} onSend={onSend} texts={placeholder === undefined ? undefined : {
    placeholder,
    steeringPlaceholder: placeholder,
  }} /></QuasselHost>;
}

function ChatView({ title, showInput = true, onSend, placeholder, suggestions, rows = 2, maxRows = 6,
  className, error, disabled, attachmentCapabilities, attachmentCapabilitiesError, ...messages }: ControlledChatProps & { error?: string; disabled?: boolean }) {
  const timestampOptions = useChatTimestampOptions();
  return (
    <section aria-label={title ?? "Chat"} className={cn(chatDisplay, className)} data-slot="chat">
      {title && <h2 className="px-4 pt-3 pb-1 text-base font-semibold">{title}</h2>}
      {error && <p className="px-4 py-3 text-base text-destructive" role="alert">{error}</p>}
      <QuasselHost><ChatPanel className="flex-1" composer={showInput && onSend ? <ChatInput
        attachmentCapabilities={attachmentCapabilities}
        attachmentCapabilitiesError={attachmentCapabilitiesError}
        disabled={disabled}
        maxRows={maxRows}
        onSend={onSend}
        placeholder={placeholder}
        rows={rows}
        running={messages.running}
        suggestions={suggestions}
      /> : undefined}>
        <QuasselChatMessages bubbleOptions={chatBubbles} codeBlockOptions={chatCodeBlocks} timestampOptions={timestampOptions("compact")} {...messages} />
      </ChatPanel></QuasselHost>
    </section>
  );
}

function ActorChat({ actor, ...props }: ActorChatProps) {
  const subscribe = useCallback((listener: () => void) => appChat().subscribe(actor, listener), [actor]);
  const read = useCallback(() => appChat().read(actor), [actor]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  const send = useCallback((text: string, attachments?: ChatAttachmentInput[]) => appChat().send(actor, text, attachments), [actor]);
  return <ChatView {...props}
    showInput={props.showInput !== false && snapshot?.readOnly !== true}
    attachmentCapabilities={snapshot?.attachmentCapabilities}
    attachmentCapabilitiesError={snapshot?.attachmentCapabilitiesError}
    disabled={snapshot === undefined || snapshot.error !== undefined || snapshot.readOnly === true}
    emptyState={props.emptyState ?? (snapshot === undefined ? <p className="px-4 py-3 text-base text-muted-foreground">Loading conversation...</p> : undefined)}
    error={snapshot?.error}
    messages={snapshot?.messages ?? emptyMessages}
    owner={props.owner === undefined ? snapshot?.owner : props.owner}
    onSend={send}
    running={snapshot?.running ?? false}
    suggestions={snapshot?.suggestions}
  />;
}

function Chat(props: ChatProps) {
  return props.actor !== undefined ? <ActorChat {...props} key={props.actor} /> : <ChatView {...props} />;
}

export { Chat, ChatMessages, ChatInput, Markdown };
