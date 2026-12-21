import { runAppAdditions, runApps, useRunAppAddition } from "@ragents/web/run-apps";
import { DockWindowActions, DockWorkspace, useDockActivePanel } from "@ragents/web/run-panel/DockWorkspace";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LayoutGridIcon, PlusIcon } from "lucide-react";
import { useAccess } from "@ragents/web/AccessContext";
import { ChatPanel } from "@schlenkr/quassel";
import { useRunPanelHost } from "@ragents/web/run-panel/host";
import { inputBarFor, useSurfaceController, type SurfaceCenterContext, type CardSectionContribution, type InputBarEntryContribution, type SessionContext, type SessionNavigation } from "@ragents/web/PluginRegistry";
import { INSPECTION_TAB_ID } from "../InspectionPanel";
import { RobotHeadIcon, StartupNotice } from "@ragents/web/ui";
import { ActorChat } from "../ActorChat";
import { ActorChatControls } from "../ActorChatControls";
import { surfaceStartupState, type SurfaceStartupState } from "../surface-startup";
import { cardSectionsClass } from "../constants";
import type { FlowSelection } from "../FlowInspector";
import { actorAddress, chatPrimaryId, runViewFrom, type RunActor, type RunView } from "@ragents/web/run-view";
import { AddresseeControl } from "./AddresseeControl";
import { ActorIcon } from "./ActorGraph";
import { runPanelActors, selectedRunPanelActor } from "./run-panel-actors";
import { chatShowsContent, useRunPanelStartup } from "./run-panel-startup";
import { saveRunPanelState, useRunPanelState, type RunPanelState } from "./run-panel-state";

const viewClass = "relative flex min-h-0 min-w-0 flex-1 flex-col";
const chatSurfaceClass = "rounded-none border-0 bg-transparent";

export function OrchestrationRunPanel(props: SurfaceCenterContext) {
  return <RunPanel key={props.session.session.id} {...props} />;
}

function RunPanel({ autoFocusChat, onAutoFocusChatSettled, surfaceElements, cardSections, inputBarEntries, navigation, renderChat, session, toolbarContainer }: SurfaceCenterContext) {
  const runId = session.session.id;
  const surface = useSurfaceController();
  const access = useAccess();
  const inspect = access.can("runs.inspect");
  const host = useRunPanelHost();
  const view = runViewFrom(session.runView);
  const stored = useRunPanelState(runId);
  const save = useCallback((patch: Partial<RunPanelState>) => saveRunPanelState(runId, { ...stored, ...patch }), [runId, stored]);
  const elements = useMemo(() => runApps(session, surfaceElements), [surfaceElements, session]);
  const additions = useMemo(() => runAppAdditions(surfaceElements, access), [access, surfaceElements]);
  const addition = useRunAppAddition(elements, session, (app) => host.openApp(runId, app.definition.id, app.definition.title ?? app.definition.id));
  const activePanel = useDockActivePanel(runId);
  const activeApp = activePanel?.startsWith("app:") ? activePanel.slice(4) : undefined;
  const selectedElement = host.kind === "browser" ? elements.find((app) => app.layoutKey === activeApp) : undefined;
  const startup = useRunPanelStartup(
    surfaceStartupState({ view, startup: session.startup, connected: session.connected, running: session.running, error: session.conversationError }),
    session.connected,
    elements.length > 0 || chatShowsContent(session.messages),
  );
  const notice = startup ? <RunPanelStartup state={startup} /> : undefined;
  const actors = useMemo(() => view ? runPanelActors(view, inspect) : [], [inspect, view]);
  const primaryId = view ? chatPrimaryId(view) : undefined;
  const selectedActor = view ? selectedRunPanelActor(view, actors, stored.actor) : undefined;
  const focusedActor = host.kind === "browser" ? actors.find((actor) => `view:actor:${actor.id}` === activePanel) ?? selectedActor : selectedActor;
  const selectedId = selectedActor?.id;
  const [visitedActors, setVisitedActors] = useState<ReadonlySet<string>>(() => new Set(stored.actor ? [stored.actor] : []));
  // The agents panel chooses the addressee through the stored state; its chat then stays mounted too.
  useEffect(() => {
    if (selectedId !== undefined) setVisitedActors((current) => current.has(selectedId) ? current : new Set([...current, selectedId]));
  }, [selectedId]);
  const selectActor = useCallback((actor: RunActor) => save({ actor: actor.id }), [save]);
  const navigate = useCallback((selection: FlowSelection) => {
    const actor = selection.type === "actor" ? actors.find((entry) => entry.id === selection.id) : undefined;
    if (actor) selectActor(actor);
    else if (inspect) navigation.openTab(INSPECTION_TAB_ID, selection);
  }, [actors, inspect, navigation, selectActor]);
  const primarySelected = selectedActor === undefined || selectedActor.id === primaryId;
  useEffect(() => {
    const selection = selectedElement ? { type: "run-app", id: selectedElement.definition.id }
      : focusedActor ? { type: "actor", id: focusedActor.id } : undefined;
    if (surface?.selection?.type !== selection?.type || surface?.selection?.id !== selection?.id) surface?.acceptSelection(selection);
  }, [focusedActor, selectedElement, surface]);
  const addressee = view && selectedActor && <AddresseeControl
    actors={actors}
    onSelect={selectActor}
    selected={selectedActor}
    view={view}
  />;

  const chat = (
    <section aria-label="Chat" className={viewClass} data-view={primarySelected ? "chat" : "actor-chat"}>
      <div className={viewClass} hidden={!primarySelected} inert={!primarySelected} style={primarySelected ? undefined : { display: "none" }}>
        {renderChat({ autoFocus: primarySelected && (!stored.actor || view !== undefined), chatElementClassName: chatSurfaceClass, notice, toolbarLeft: addressee })}
      </div>
      {view && actors.filter((actor) => actor.id !== primaryId && (visitedActors.has(actor.id) || actor.id === selectedActor?.id)).map((actor) => {
        const selected = actor.id === selectedActor?.id;
        return <div className={viewClass} hidden={!selected} inert={!selected} key={actor.id} style={selected ? undefined : { display: "none" }}>
          <ActorRunPanelChat actor={actor} autoFocus={autoFocusChat && selected && session.connected} onAutoFocusSettled={onAutoFocusChatSettled} cardSections={cardSections} inputBarEntries={inputBarEntries} navigation={navigation} notice={notice} onNavigate={navigate} session={session} toolbarLeft={addressee} view={view} />
        </div>;
      })}
    </section>
  );
  if (host.kind === "browser") return <DockWorkspace additions={additions} apps={elements} chat={chat} chatIcon={<span className="grid size-5 flex-none place-items-center rounded-full bg-glass-primary text-foreground [&>svg]:size-3"><RobotHeadIcon /></span>}
    navigation={navigation} session={session} panels={view ? actors.map((actor) => ({
      id: `actor:${actor.id}`,
      title: `@${actorAddress(actor)}`,
      icon: <ActorIcon actor={actor} className="size-5" view={view} />,
      content: <ActorRunPanelChat actor={actor} cardSections={cardSections} inputBarEntries={inputBarEntries} navigation={navigation} notice={notice} onNavigate={navigate} session={session} view={view} />,
    })) : []} />;
  const appActions = (elements.length > 0 || additions.length > 0) && <DockWindowActions items={elements.map(({ definition }) => ({ id: definition.id, title: definition.title ?? definition.id, icon: <LayoutGridIcon /> }))}
    extras={additions.map((entry) => ({ id: entry.id, title: entry.label, icon: <PlusIcon />, hint: entry.label }))}
    onOpen={(id) => {
      const entry = additions.find((candidate) => candidate.id === id);
      if (entry) addition.start(entry);
      else host.openApp(runId, id, elements.find(({ definition }) => definition.id === id)?.definition.title ?? id);
    }} />;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app" data-run-panel="run">
    {addition.dialog}
    {toolbarContainer ? createPortal(appActions, toolbarContainer) : appActions && <nav aria-label="Mini-apps of the run" className="flex min-w-0 flex-none items-center border-b border-border bg-shell px-2 py-2">{appActions}</nav>}
    {chat}
  </div>;
}

export function ActorRunPanelChat({ actor, autoFocus, onAutoFocusSettled, cardSections, inputBarEntries, navigation, notice, onNavigate, session, toolbarLeft, view }: {
  actor: RunActor;
  autoFocus?: boolean;
  onAutoFocusSettled?: () => void;
  cardSections: readonly CardSectionContribution[];
  inputBarEntries: readonly InputBarEntryContribution[];
  navigation: SessionNavigation;
  notice?: ReactNode;
  onNavigate: (selection: FlowSelection) => void;
  session: SessionContext;
  toolbarLeft?: ReactNode;
  view: RunView;
}) {
  const running = actor.lifecycle?.kind === "running";
  const bar = useMemo(() => inputBarFor(inputBarEntries, { actorId: actor.id, navigation, session }), [inputBarEntries, actor.id, navigation, session]);
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className={`${cardSectionsClass} max-h-[40%] flex-none overflow-auto overscroll-contain border-t-0 border-b`} data-slot="card-sections">
      {cardSections.map(({ id, Section }) => <Section actor={actor} key={id} navigation={navigation} session={session} />)}
    </div>
    <ChatPanel bar={bar} className="flex-1" composer={<ActorChatControls actor={actor} autoFocus={autoFocus} onAutoFocusSettled={onAutoFocusSettled} presentation="panel"
      running={running} display="panel" suggestions={session.suggestions} toolbarLeft={toolbarLeft} view={view} />}>
      {notice ?? <ActorChat actor={actor} conversation={session.actorConversations?.[actor.id]} historyError={session.conversationError} onNavigate={onNavigate}
        presentation="inspector" primaryMessages={session.messages} running={running} display="panel" view={view} />}
    </ChatPanel>
  </div>;
}

/** The loading state centered in the chat; it only moves up where it would otherwise end up under the input. */
function RunPanelStartup({ state }: { state: SurfaceStartupState }) {
  return <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto_minmax(var(--qsl-composer-height,0px),1fr)] justify-items-center overflow-hidden p-6">
    <StartupNotice className="row-start-2" state={state} />
  </div>;
}
