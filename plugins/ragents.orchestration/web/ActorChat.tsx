import { useAccess } from "@ragents/web/AccessContext";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@ragents/web/ui";
import { useCallback, useMemo } from "react";
import { ChatMessages, type Message } from "@schlenkr/quassel";
import { useActionDescriber, useActionRenderer, useToolRenderer } from "@ragents/web/PluginRegistry";
import { useChatViewSettings } from "@ragents/web/chat-view-settings";
import { actorChatMessages } from "@ragents/web/actor-conversation";
import type { FlowSelection } from "./FlowInspector";
import type { RunActor, RunView } from "@ragents/web/run-view";

const emptyMessages: readonly Message[] = [];
const codeBlocks = { wrap: true } as const;

export function ActorChat({ actor, view, presentation, display = presentation, primaryMessages = emptyMessages, conversation, historyError, running = false, className, onNavigate, scrollerRef }: {
  actor: RunActor;
  view: RunView;
  presentation: "panel" | "inspector";
  /** Key of the display surface for the remembered detail level; defaults to the presentation. */
  display?: string;
  primaryMessages?: readonly Message[];
  conversation?: readonly Message[];
  historyError?: string;
  running?: boolean;
  className?: string;
  onNavigate: (selection: FlowSelection) => void;
  scrollerRef?: (element: HTMLDivElement | null) => void;
}) {
  const inspect = useAccess().can("runs.inspect");
  const chatView = useChatViewSettings(view.id, actor.id, "agents", display);
  const compact = presentation === "inspector" && display !== "panel";
  const renderTool = useToolRenderer();
  const renderAction = useActionRenderer();
  const describeAction = useActionDescriber();
  const configuredMode = chatView.detailMode;
  const detailMode = inspect || configuredMode === "off" ? configuredMode : "current";
  const messages = useMemo(() => actorChatMessages(view, actor, primaryMessages, conversation), [view, actor, primaryMessages, conversation]);
  const openLink = useCallback((href: string) => {
    const match = /^flow:(actor|input|turn|subscription|action|artifact)\/(.+)$/.exec(href);
    if (!match) return false;
    if (!inspect) return true;
    onNavigate({ type: match[1] as FlowSelection["type"], id: match[2] });
    return true;
  }, [inspect, onNavigate]);
  return <>
    {historyError && <p className="my-2 text-sm text-destructive" role="alert">{historyError}</p>}
    <ChatMessages
    className={className}
    bubbleOptions={chatView.bubbleOptions}
    codeBlockOptions={codeBlocks}
    detailMode={detailMode}
    transcriptMode={chatView.transcriptMode}
    emptyState={<Empty><EmptyHeader><EmptyTitle>{actor.kind === "script" ? "No history yet" : "No conversation yet"}</EmptyTitle><EmptyDescription>{actor.kind === "script" ? "Program inputs and their processing appear here." : "Write a message to start the conversation."}</EmptyDescription></EmptyHeader></Empty>}
    describeAction={describeAction}
    messages={messages}
    renderAction={renderAction}
    renderTool={renderTool}
    owner={actor.id}
    onLinkClick={openLink}
    running={running}
    showTimestamps={chatView.showTimestamps}
    renderSystemIcon={chatView.renderSystemIcon}
    timestampOptions={chatView.timestampOptions(compact ? "compact" : "regular")}
    stepsExpandable={inspect && chatView.stepsExpandable}
    scrollerRef={scrollerRef}
    />
  </>;
}
