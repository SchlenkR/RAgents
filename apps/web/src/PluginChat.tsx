import { cardFrame } from "@ragents/ui/ui/card.tsx";
import { ComposerToolbar } from "./chat/ComposerNotice";
import { appendPluginEvent } from "./lib/append-plugin-event";
import { runAppAdditions, runApps, selectedRunApp, RunAppView } from "./run-apps";
import { isRecord } from "./lib/guards";
import { canStopRun, RunAccessScope, useAccess } from "./AccessContext";
import { readOnlyReason } from "./run-sharing";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  memo,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ChatMessages, ChatPanel, type ChatAttachmentInput, type ChatEvent, type ToolInfo } from "@schlenkr/quassel";
import { primaryChatState, primaryIsProgram, programChatNotice } from "./chat/chat-target";
import { StoppedRunNotice } from "./chat/StoppedRunNotice";
import { RunUrls } from "./chat/RunUrls";
import { chatCodeBlocks } from "@ragents/ui/chat/QuasselHost.tsx";
import { StoppedActorNotice } from "./chat/StoppedActorNotice";
import { ChatViewSwitches, useChatViewSettings } from "./chat-view-settings";
import { useChat } from "./chat/useChat";
import { visibleChatMessages } from "./chat/suggestions";
import { ChatContextUsage } from "./chat/ChatContextUsage";
import { runUserLocation, type ChatRunLocation } from "./chat/user-location";
import { dismissAction, interruptActorTurn, type SessionInfo } from "./api";
import { useRunStore } from "./RunStore";
import { withToolSummaries } from "./toolLine";
import { runViewFrom } from "./run-view";
import { StartOptionControls, StartOptionPresetErrors, StartOptionsProvider, useStartOptions } from "./StartOptions";
import { useAttachmentCapabilities } from "./chat/useAttachmentCapabilities";
import { StartEntryDialog, type StartPrompt } from "./StartEntryDialog";
import { StatusGroup } from "./StatusGroup";
import { RunPanelHeader } from "./run-panel/RunPanelHeader";
import { DockToolsContext, DockWorkspace, type DockPanelDrag, type DockPanelOpen } from "./run-panel/DockWorkspace";
import { activeDockTool, transitionDockSide, workspaceTabPanelId } from "./run-panel/dock-state";
import { useDockStorage } from "./run-panel/dock-storage";
import { useRunPanelHost } from "./run-panel/host";
import type { RunPanelWorkstation } from "@ragents/ui/run-panel/host-contract.ts";
import { RunPanelMenu } from "./run-panel/RunPanelMenu";
import { RunPanelWorkspace } from "./run-panel/RunPanelWorkspace";
import { activeWorkspaceTab, saveRunPanelWorkspaceState, useRunPanelWorkspaceState } from "./run-panel/workspace-state";
import { Badge, cn } from "./ui";
import { SurfaceModalContext, RunModalContext } from "./ui/dialog";
import {
  ChatStepsProvider,
  PluginSessionProviders,
  inputBarFor,
  useActionDescriber,
  useActionRenderer,
  useToolRenderer,
  primaryChatActor,
  useSurfaceController,
  type ChatDisplayOptions,
  type PluginEvent,
  type PluginRegistry,
  type SessionContext,
  type SessionNavigation,
  type StartEntry,
  type WorkspaceTabContribution,
} from "./PluginRegistry";


const chatElementClass = cn(cardFrame, "flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden");

/** The shared run panel or one mini-app in an editor. */
export type ChatLayout = "panel" | { element: string };

/** A draft that shows only the guide or parameter form of its template until the run starts. */
export interface StartDialog {
  readonly entry: StartEntry;
  readonly prompt: StartPrompt;
  readonly onClose: () => void;
}

interface PluginChatProps {
  autoFocusChat?: boolean;
  onAutoFocusChatSettled?: () => void;
  layout?: ChatLayout;
  toolbarContainer?: HTMLElement | null;
  statusContainer?: HTMLElement | null;
  menuContainer?: HTMLElement | null;
  headerContainer?: HTMLElement | null;
  startDialog?: StartDialog;
  initialStartOptions?: Readonly<Record<string, unknown>>;
  onStarted?: () => void;
  onLocationChange?: (location: ChatRunLocation) => void;
  onViewed?: (runId: string, revision: number) => void;
  onOpenRun?: (runId: string) => void;
  viewing?: boolean;
  registry: PluginRegistry;
  session: SessionInfo;
  workstation?: RunPanelWorkstation;
}

interface ChatWorkspaceProps {
  openPanel: RefObject<DockPanelOpen | undefined>;
  autoFocusChat?: boolean;
  onAutoFocusChatSettled?: () => void;
  layout: ChatLayout;
  toolbarContainer?: HTMLElement | null;
  statusContainer?: HTMLElement | null;
  menuContainer?: HTMLElement | null;
  panelState: "expanded" | "collapsed";
  onTogglePanel: () => void;
  headerContainer?: HTMLElement | null;
  startDialog?: StartDialog;
  onStarted: () => void;
  onModalContainer: (element: HTMLDivElement | null) => void;
  onSurfaceModalContainer: (element: HTMLDivElement | null) => void;
  navigation: SessionNavigation;
  pendingTabIds: readonly string[];
  registry: PluginRegistry;
  runError?: string;
  session: SessionContext;
  tabs: readonly WorkspaceTabContribution[];
}

export const PluginChat = memo(function PluginChat({ autoFocusChat, onAutoFocusChatSettled, layout = "panel", headerContainer, toolbarContainer, statusContainer, menuContainer, initialStartOptions, onStarted, onLocationChange, onViewed, onOpenRun, viewing = false, registry, session, startDialog, workstation }: PluginChatProps) {
  const access = useAccess();
  const host = useRunPanelHost();
  const startOnly = startDialog !== undefined;
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(null);
  const [surfaceModalContainer, setSurfaceModalContainer] = useState<HTMLDivElement | null>(null);
  const [pluginEvents, setPluginEvents] = useState<readonly PluginEvent[]>([]);
  const onChatEvent = useCallback((event: ChatEvent) => {
    if (event.kind === "reset") setPluginEvents([]);
    if (event.kind !== "plugin") return;
    const { pluginId, type, payload, at } = event;
    setPluginEvents((current) => appendPluginEvent(current, { pluginId, type, payload, at }));
  }, []);
  const { messages, suggestions, running, connected, startup, send: sendMessage, startSkill, start } = useChat(session.id, onChatEvent, !startOnly, registry.chatSuggestions);
  const send = useCallback((text: string, attachments?: ChatAttachmentInput[], entryId?: string) =>
    entryId === undefined ? sendMessage(text, attachments) : startSkill(entryId, text, attachments), [sendMessage, startSkill]);
  const runStore = useRunStore(session.id, startOnly || registry.needsRunView || onViewed !== undefined, !startOnly);
  const actorConversations = useMemo(() => runStore.conversations && registry.chatSuggestions
    ? Object.fromEntries(Object.entries(runStore.conversations).map(([id, history]) => [id, visibleChatMessages(history, registry.chatSuggestions)]))
    : runStore.conversations, [runStore.conversations, registry.chatSuggestions]);
  useEffect(() => {
    const view = runStore.view;
    if (!viewing || !onViewed || runStore.error || !isRecord(view) || view.id !== session.id || typeof view.revision !== "number") return;
    const revision = view.revision;
    const markViewed = () => {
      if (document.visibilityState === "visible") onViewed(session.id, revision);
    };
    markViewed();
    document.addEventListener("visibilitychange", markViewed);
    return () => document.removeEventListener("visibilitychange", markViewed);
  }, [viewing, onViewed, runStore.view, runStore.error, session.id]);
  const startReported = useRef(false);
  const startMounted = useRef(false);
  useEffect(() => {
    startMounted.current = true;
    return () => { startMounted.current = false; };
  }, []);
  const reportStarted = useCallback(() => {
    if (!startMounted.current || startReported.current) return;
    startReported.current = true;
    onStarted?.();
  }, [onStarted]);
  const runExists = runStore.view !== undefined;
  useEffect(() => {
    if (startOnly && runExists) reportStarted();
  }, [reportStarted, runExists, startOnly]);
  const [tabSelections, setTabSelections] = useState<Record<string, unknown>>({});
  const [pendingTabIds, setPendingTabIds] = useState<readonly string[]>([]);
  const knownClientToolIds = useRef<Set<string>>(new Set());

  const sessionContext = useMemo<SessionContext>(() => ({
    connected,
    pluginEvents,
    messages,
    suggestions,
    actorConversations,
    conversationError: runStore.error,
    runView: runStore.view,
    running,
    startup,
    send,
    session,
    start,
    workstation,
  }), [connected, pluginEvents, messages, suggestions, runStore.view, actorConversations, runStore.error, running, startup, send, session, start, workstation]);

  const registeredTabs = useMemo(() => registry.registeredTabs(sessionContext, access).filter((tab) => !tab.hosts || tab.hosts.includes(host.kind)), [access, host.kind, registry, sessionContext]);
  const availableTabs = useMemo(() => registry.availableTabs(sessionContext, access).filter((tab) => !tab.hosts || tab.hosts.includes(host.kind)), [access, host.kind, registry, sessionContext]);
  const { activeTabId, panelState, showTab, togglePanel, openPanel } = useWorkspaceTabs(session.id, availableTabs);

  const openTab = useCallback((tabId: string, selection?: unknown) => {
    if (!registeredTabs.some((tab) => tab.id === tabId)) {
      throw new Error("Sidebar tab is not registered: " + tabId);
    }
    if (selection !== undefined) {
      setTabSelections((current) => ({ ...current, [tabId]: selection }));
    }
    showTab(tabId);
  }, [registeredTabs, showTab]);

  const selectionFor = useCallback((tabId: string) => tabSelections[tabId], [tabSelections]);

  const revealEntity = useCallback((entity: { type: string; id: string }) => {
    const target = registry.targetForEntity(entity, sessionContext);
    if (!target || !registeredTabs.some((tab) => tab.id === target.tabId)) return false;
    openTab(target.tabId, target.selection);
    return true;
  }, [openTab, registeredTabs, registry, sessionContext]);

  const navigation = useMemo<SessionNavigation>(() => ({
    activeTabId,
    openTab,
    revealEntity,
    selectionFor,
    openRun: onOpenRun,
  }), [activeTabId, openTab, revealEntity, selectionFor, onOpenRun]);

  useEffect(() => {
    const targets: Array<{ callId: string; tabId: string }> = [];
    for (const message of messages) {
      const tool = message.tool;
      if (!tool || knownClientToolIds.current.has(tool.id)) continue;
      const target = registry.presenterFor(tool)?.reveal?.(tool, sessionContext);
      if (target) targets.push({ callId: tool.id, tabId: target.tabId });
    }
    for (const target of targets) knownClientToolIds.current.add(target.callId);
    if (targets.length === 0) return;
    setPendingTabIds((current) => {
      const added = targets
        .map((target) => target.tabId)
        .filter((tabId) => tabId !== activeTabId && !current.includes(tabId));
      return added.length === 0 ? current : [...new Set([...current, ...added])];
    });
  }, [activeTabId, messages, registry, sessionContext]);

  useEffect(() => {
    setPendingTabIds((current) =>
      current.includes(activeTabId) ? current.filter((tabId) => tabId !== activeTabId) : current);
  }, [activeTabId]);

  return (
    <RunAccessScope operable={session.operable !== false} stoppable={session.sharedAccess !== "read"}>
    <RunModalContext.Provider value={startOnly ? null : modalContainer}>
    <SurfaceModalContext.Provider value={startOnly ? null : surfaceModalContainer}>
    <ChatStepsProvider policy={registry.chatDisplayPolicy}>
      <StartOptionsProvider
        connected={connected}
        entry={startDialog?.entry.action === "skill" && startDialog.entry.fixedStartOptions ? startDialog.entry.id : undefined}
        initialValues={initialStartOptions}
        messageCount={messages.length}
        sessionId={session.id}
      >
        <PluginSessionProviders navigation={navigation} registry={registry} session={sessionContext}>
          <RunUrls resolve={registry.resolveRunUrl} runId={session.id}>
          {!startOnly && onLocationChange && <UserLocationReporter activeTabId={navigation.activeTabId} onChange={onLocationChange}
            panelVisible={panelState === "expanded"} runId={session.id} tabs={availableTabs} />}
          <ChatWorkspace
            openPanel={openPanel}
            autoFocusChat={autoFocusChat}
            onAutoFocusChatSettled={onAutoFocusChatSettled}
            layout={layout}
            toolbarContainer={toolbarContainer}
            panelState={panelState}
            onTogglePanel={togglePanel}
            headerContainer={headerContainer}
            statusContainer={statusContainer}
            menuContainer={menuContainer}
            onModalContainer={setModalContainer}
            onSurfaceModalContainer={setSurfaceModalContainer}
            onStarted={reportStarted}
            startDialog={startDialog}
            navigation={navigation}
            pendingTabIds={pendingTabIds}
            registry={registry}
            runError={runStore.error}
            session={sessionContext}
            tabs={availableTabs}
          />
          </RunUrls>
        </PluginSessionProviders>
      </StartOptionsProvider>
    </ChatStepsProvider>
    </SurfaceModalContext.Provider>
    </RunModalContext.Provider>
    </RunAccessScope>
  );
});

function useWorkspaceTabs(runId: string, availableTabs: readonly WorkspaceTabContribution[]) {
  const host = useRunPanelHost();
  const openPanel = useRef<DockPanelOpen | undefined>(undefined);
  const { state: dock, update: updateDock } = useDockStorage(runId);
  const stored = useRunPanelWorkspaceState(runId);
  const dockTab = activeDockTool(dock);
  const activeTabId = host.kind === "browser" ? availableTabs.find((tab) => tab.id === dockTab)?.id ?? "" : activeWorkspaceTab(stored, availableTabs);
  const panelState = activeTabId === "" ? "collapsed" : "expanded";
  const firstTabId = availableTabs[0]?.id ?? null;
  const showTab = useCallback((tabId: string) => {
    const tab = availableTabs.find((entry) => entry.id === tabId);
    if (host.kind === "vscode") saveRunPanelWorkspaceState(runId, { ...stored, tab: tabId });
    else if (tab) openPanel.current?.(workspaceTabPanelId(tab));
  }, [availableTabs, host.kind, runId, stored]);
  const togglePanel = useCallback(() => {
    if (host.kind === "browser") updateDock((state) => transitionDockSide(state, { type: "close" }));
    else saveRunPanelWorkspaceState(runId, { ...stored, tab: panelState === "expanded" ? null : stored.tab ?? firstTabId });
  }, [updateDock, host.kind, firstTabId, panelState, runId, stored]);
  return { activeTabId, panelState, showTab, togglePanel, openPanel } as const;
}

function UserLocationReporter({ activeTabId, onChange, panelVisible, runId, tabs }: {
  activeTabId: string;
  onChange: (location: ChatRunLocation) => void;
  panelVisible: boolean;
  runId: string;
  tabs: readonly WorkspaceTabContribution[];
}) {
  const surface = useSurfaceController();
  const location = runUserLocation(runId, activeTabId, tabs, panelVisible, surface?.selection);
  const { tab, selection } = location;
  const type = selection?.type;
  const id = selection?.id;
  useLayoutEffect(() => {
    onChange({ runId, tab, selection: type !== undefined && id !== undefined ? { type, id } : null });
  }, [onChange, runId, tab, type, id]);
  return null;
}

function ChatWorkspace({
  openPanel,
  autoFocusChat,
  onAutoFocusChatSettled,
  layout,
  toolbarContainer = null,
  panelState,
  onTogglePanel,
  headerContainer,
  statusContainer = null,
  menuContainer,
  onModalContainer,
  onSurfaceModalContainer,
  onStarted,
  startDialog,
  navigation,
  pendingTabIds,
  registry,
  runError,
  session,
  tabs,
}: ChatWorkspaceProps) {
  const access = useAccess();
  const [dockActionsContainer, setDockActionsContainer] = useState<HTMLDivElement | null>(null);
  const host = useRunPanelHost();
  const panelDrag = useRef<DockPanelDrag | undefined>(undefined);
  const dockTools = useMemo(() => ({ tabs, pendingTabIds, actionsContainer: dockActionsContainer, menuContainer, openPanel, panelDrag: host.kind === "browser" && typeof layout !== "object" ? panelDrag : undefined }), [tabs, pendingTabIds, dockActionsContainer, menuContainer, openPanel, host.kind, layout]);
  const headerContributions = registry.headersFor(session, access);
  const startSession = useMemo<SessionContext>(() => {
    const attempt = async (work: () => Promise<void>) => {
      await work();
      onStarted();
    };
    return {
      ...session,
      send: (text, attachments, entryId) => attempt(() => session.send(text, attachments, entryId)),
      start: (entryId, parameters) => attempt(() => session.start(entryId, parameters)),
    };
  }, [onStarted, session]);
  const attention = registry.attention
    .map((contribution) => contribution.assess(session))
    .find((state) => state !== undefined);
  const attentionActive = attention !== undefined;
  useEffect(() => {
    if (!attentionActive) return;
    const previous = document.title;
    document.title = "\u{25CF} " + previous;
    return () => {
      document.title = previous;
    };
  }, [attentionActive]);
  const hasWorkspace = host.kind === "vscode" && !startDialog && tabs.length > 0;
  const openTabId = panelState === "expanded" ? navigation.activeTabId : undefined;
  const SurfaceRunPanel = registry.surface?.RunPanel;
  const bindCompactContainers = useCallback((element: HTMLDivElement | null) => {
    onModalContainer(element);
    onSurfaceModalContainer(element);
  }, [onSurfaceModalContainer, onModalContainer]);

  const renderTool = useToolRenderer();

  const renderChat = (options: ChatDisplayOptions = {}) => (
    <ChatSurface
      autoFocus={autoFocusChat && options.autoFocus !== false}
      navigation={navigation}
      onAutoFocusSettled={onAutoFocusChatSettled}
      options={options}
      registry={registry}
      renderTool={renderTool}
      session={session}
    />
  );

  if (startDialog) return <StartEntryDialog entry={startDialog.entry} onClose={startDialog.onClose} onStarted={onStarted} prompt={startDialog.prompt} registry={registry} session={startSession} />;

  const status = host.kind === "browser" && registry.sessionStatus.filter((entry) => !entry.readRight || access.can(entry.readRight)).map(({ id, order, Status }) => <StatusGroup container={statusContainer} key={id} label="Run actions" order={order}>
    <Status navigation={navigation} session={session} />
  </StatusGroup>);
  const header = headerContainer && createPortal(
    <RunPanelHeader actionsRef={setDockActionsContainer} attention={attention} contributions={headerContributions} navigation={navigation} registry={registry} runError={runError} session={session} working={session.running} />, headerContainer);

  return (
    <DockToolsContext.Provider value={dockTools}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {status}
        {header}
        {hasWorkspace && typeof layout !== "object" && <RunPanelMenu container={menuContainer} onPick={(id) => id === openTabId ? onTogglePanel() : navigation.openTab(id)}
          views={tabs.map((tab) => ({ id: tab.id, title: tab.label, icon: <tab.Icon />, open: tab.id === openTabId, badge: pendingTabIds.includes(tab.id) ? <Badge tone="info">New activity</Badge>
            : tab.Badge && <tab.Badge active={tab.id === openTabId} navigation={navigation} selection={navigation.selectionFor(tab.id)} session={session} /> }))} />}
        <div className="relative isolate flex min-h-0 min-w-0 flex-1" ref={bindCompactContainers}>
          {typeof layout === "object"
            ? <SurfaceElementView elementId={layout.element} navigation={navigation} registry={registry} session={session} />
            : <>
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                {SurfaceRunPanel
                  ? <SurfaceRunPanel
                    autoFocusChat={autoFocusChat}
                    onAutoFocusChatSettled={onAutoFocusChatSettled}
                    toolbarContainer={dockActionsContainer ?? toolbarContainer}
                    statusContainer={statusContainer}
                    cardSections={registry.cardSections}
                    inputBarEntries={registry.inputBarEntries}
                    surfaceElements={registry.surfaceElements}
                    navigation={navigation}
                    renderChat={renderChat}
                    session={session}
                    tabIds={tabs.map((tab) => tab.id)}
                  />
                  : host.kind === "browser"
                    ? <DockWorkspace additions={runAppAdditions(registry.surfaceElements, access)} apps={runApps(session, registry.surfaceElements)} chat={renderChat()} navigation={navigation} session={session} />
                    : <DefaultCenter renderChat={renderChat} />}
                {hasWorkspace && <RunPanelWorkspace navigation={navigation} onClose={onTogglePanel} open={panelState === "expanded"} session={session} tabs={tabs} />}
              </div>
            </>}
        </div>
      </div>
    </DockToolsContext.Provider>
  );
}

function DefaultCenter({ renderChat }: {
  renderChat: (options?: ChatDisplayOptions) => ReactNode;
}) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden" data-view="chat">
        {renderChat()}
      </div>
    </div>
  );
}

/** A surface element at full size, for example a mini-app in the VS Code editor area. */
function SurfaceElementView({ elementId, navigation, registry, session }: {
  elementId: string;
  navigation: SessionNavigation;
  registry: PluginRegistry;
  session: SessionContext;
}) {
  const match = selectedRunApp(runApps(session, registry.surfaceElements), elementId);
  if (!match) return <div className="m-auto max-w-[420px] p-6 text-center text-muted-foreground" role="status">
    {session.runView === undefined ? "Loading run ..." : "This mini-app is not available in the run: it was removed or is hidden, or the address is wrong."}
  </div>;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-view="element">
    <RunAppView app={match} navigation={navigation} session={session} />
  </div>;
}

function ChatSurface({
  autoFocus,
  navigation,
  onAutoFocusSettled,
  options,
  registry,
  renderTool,
  session,
}: {
  autoFocus?: boolean;
  navigation: SessionNavigation;
  onAutoFocusSettled?: () => void;
  options: ChatDisplayOptions;
  registry: PluginRegistry;
  renderTool: (tool: ToolInfo) => ReactNode;
  session: SessionContext;
}) {
  const access = useAccess();
  const writable = access.can("runs.write");
  const renderAction = useActionRenderer();
  const describeAction = useActionDescriber();
  const actorId = primaryChatActor(session.runView);
  const chatView = useChatViewSettings(session.session.id, actorId, "primary");
  const [sendError, setSendError] = useState<string>();
  const startOptions = useStartOptions();
  const attachments = useAttachmentCapabilities(session.session.id, "primary", JSON.stringify(startOptions.options.map(({ id, value }) => [id, value])));
  const messages = useMemo(() => withToolSummaries(session.messages), [session.messages]);
  const bar = useMemo(() => inputBarFor(registry.inputBarEntries, { actorId, navigation, session }), [registry, actorId, navigation, session]);
  const working = session.connected && session.running;
  const partner = primaryChatState(session.runView, session.session.id);
  const view = runViewFrom(session.runView);
  const partnerId = view?.id === session.session.id ? view.primaryActorId ?? undefined : undefined;
  const stop = canStopRun(access) && working && partnerId !== undefined ? () => {
    setSendError(undefined);
    void interruptActorTurn(session.session.id, partnerId).catch((error: unknown) => setSendError(error instanceof Error ? error.message : String(error)));
  } : undefined;
  return (
    <ChatPanel
      bar={bar}
      className={cn(chatElementClass, options.chatElementClassName)}
      composer={
        primaryIsProgram(session.runView, session.session.id) ? <div className="flex min-w-0 flex-col gap-2">
          <p className="text-muted-foreground">{programChatNotice}</p>
          <div className="flex min-w-0 items-center gap-2">
            {options.toolbarLeft}<ChatViewSwitches settings={chatView} />
            <StoppedRunNotice runId={session.session.id} view={session.runView} />
          </div>
        </div>
        : partner.kind === "stopped" ? <StoppedActorNotice actor={partner.actor} runId={session.session.id} toolbar={<>{options.toolbarLeft}<ChatViewSwitches settings={chatView} /></>} />
        : <>
          {sendError && <p className="text-base text-destructive" role="alert">{sendError}</p>}
          <StartOptionPresetErrors className="text-base text-destructive" />
          <ComposerToolbar
            {...attachments}
            autoFocus={autoFocus}
            onAutoFocusSettled={onAutoFocusSettled}
            disabled={!session.connected || !writable}
            suggestions={writable && session.connected ? session.suggestions : undefined}
            sendDisabled={attachments.sendDisabled || startOptions.applyingPresets || startOptions.presetErrors.length > 0}
            maxRows={4}
            texts={writable ? undefined : { placeholder: readOnlyReason(session.session) }}
            onSend={(text, attachments) => {
              setSendError(undefined);
              return session.send(text, attachments);
            }}
            onStop={stop}
            rows={1}
            running={working}
            toolbarLeft={
              <>
                {options.toolbarLeft}
                <ChatViewSwitches settings={chatView} />
                <StoppedRunNotice runId={session.session.id} view={session.runView} />
              </>
            }
            toolbarRight={<><ChatContextUsage runId={session.session.id} revision={JSON.stringify(startOptions.options.map(({ id, value }) => [id, value]))} /><StartOptionControls disabled={!session.connected || !writable} placement="composer" registry={registry} /></>}
          />
        </>
      }
    >
      {options.notice ?? <ChatMessages
        bubbleOptions={chatView.bubbleOptions}
        codeBlockOptions={chatCodeBlocks}
        detailMode={chatView.detailMode}
        transcriptMode={chatView.transcriptMode}
        messages={messages}
        describeAction={describeAction}
        onDismissAction={writable ? (actionId) => void dismissAction(session.session.id, actionId) : undefined}
        renderAction={renderAction}
        renderTool={renderTool}
        running={working}
        scrollerRef={options.chatScrollerRef}
        showTimestamps={chatView.showTimestamps}
        renderSystemIcon={chatView.renderSystemIcon}
        timestampOptions={chatView.timestampOptions("regular")}
        stepsExpandable={chatView.stepsExpandable}
      />}
    </ChatPanel>
  );
}
