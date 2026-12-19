import { CheckIcon, FolderIcon, ServerIcon, SettingsIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { RunSwitcherContent } from "../run-panel/RunSwitcher";
import { Button, ConnectionStateIcon, HeaderDropdown, InteractiveItem, OverflowTabs, OverflowTabsList } from "../ui";
import { connectionStateWord } from "@ragents/ui/ui/state-vocabulary.ts";
import { RowActions } from "./ConnectionsPage";
import { busyState, connectionState, routeLabel, stateDetail } from "./connection-state";
import type { ConnectionView, PanelAction, PanelDropdown } from "./contract";
import { LoginDialog } from "./PanelDialogs";

interface ViewDropdownProps {
  dropdown: PanelDropdown;
  send: (action: PanelAction) => void;
  onClose: () => void;
}

export function ViewDropdown(props: ViewDropdownProps) {
  return props.dropdown.kind === "runs" ? <RunsDropdown {...props} /> : <EnvironmentsDropdown {...props} />;
}

// The buttons lie outside the page, at the right end of the view's title bar; the dropdown opens right below them.
const belowTitleButtons = () => ({ contextElement: document.body, getBoundingClientRect: () => new DOMRect(window.innerWidth - 8, 0, 0, 0) });

function TitleDropdown({ label, variant, initialFocus, onClose, children }: {
  label: string;
  variant: "search" | "menu";
  initialFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  return <HeaderDropdown align="end" anchor={belowTitleButtons} initialFocus={initialFocus} label={label}
    onOpenChange={(open) => { if (!open) onClose(); }} open variant={variant}>{children}</HeaderDropdown>;
}

/** The runs of every configured server, one tab per server. */
function RunsDropdown({ dropdown, send, onClose }: ViewDropdownProps) {
  const { state: { connections }, current } = dropdown;
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState(current?.connection);
  const [login, setLogin] = useState<string>();
  const connection = connections.find(({ name }) => name === chosen) ?? connections[0];
  const signingIn = connections.find(({ name }) => name === login);
  if (signingIn) return <LoginDialog connection={signingIn} onClose={() => setLogin(undefined)} send={send} />;
  const tabs = connections.length > 1 && connection && <OverflowTabs className="contents" onValueChange={setChosen} value={connection.name}>
    <OverflowTabsList aria-label="Servers" fit items={connections.map((item) => ({
      value: item.name,
      label: item.name,
      ...(item.state.kind === "connected" ? {} : { icon: <ConnectionStateIcon state={connectionState(item)} /> }),
    }))} listClassName="h-9" />
  </OverflowTabs>;
  return <TitleDropdown initialFocus={input} label="Runs" onClose={onClose} variant="search">
    {connection === undefined ? <p className="px-2 text-muted-foreground">No server set up.</p>
      : <RunSwitcherContent current={current?.connection === connection.name ? current.runId : undefined} inputRef={input} leading={tabs}
        onAll={() => send({ action: "showRuns", name: connection.name })} onClose={onClose}
        onOpen={(runId) => send({ action: "openRun", name: connection.name, runId })} runs={connection.runs}
        unavailable={connection.state.kind === "connected" ? undefined : <ServerState connection={connection} onLogin={setLogin} send={send} />} />}
  </TitleDropdown>;
}

function EnvironmentsDropdown({ dropdown, send, onClose }: ViewDropdownProps) {
  const { state: { connections }, current } = dropdown;
  const first = useRef<HTMLButtonElement>(null);
  const focused = connections.some(({ name }) => name === current?.connection) ? current?.connection : connections[0]?.name;
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
    const index = items.findIndex((item) => item === event.target);
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const choose = (action: PanelAction) => {
    onClose();
    send(action);
  };
  return <TitleDropdown initialFocus={first} label="Switch environment" onClose={onClose} variant="menu">
    <div className="grid min-w-0" onKeyDown={move}>
      {connections.length > 0 && <ul aria-label="Environments" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_fit-content(55%)_auto]">
        {connections.map((connection) => <EnvironmentLine connection={connection} current={connection.name === current?.connection} key={connection.name}
          onChoose={() => choose({ action: "selectEnvironment", name: connection.name })} ref={connection.name === focused ? first : undefined} />)}
      </ul>}
      <div className="-mx-2 mt-2 border-t border-border px-2 pt-2">
        <Button className="w-full justify-start" onClick={() => choose({ action: "page", page: "connections" })} ref={focused === undefined ? first : undefined} variant="ghost">
          <SettingsIcon />Manage environments
        </Button>
      </div>
    </div>
  </TitleDropdown>;
}

function EnvironmentLine({ connection, current, onChoose, ref }: {
  connection: ConnectionView;
  current: boolean;
  onChoose: () => void;
  ref: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const state = connectionState(connection);
  const Icon = connection.kind === "profile" ? FolderIcon : ServerIcon;
  return <li aria-current={current || undefined} className="col-span-full grid min-w-0 grid-cols-subgrid">
    <InteractiveItem aria-description={`${connectionStateWord(state)} / ${connection.address}`} aria-label={connection.name}
      className="col-span-full grid min-h-8 min-w-0 grid-cols-subgrid items-center gap-x-2 rounded-md border-0 px-2 text-left" onClick={onChoose} ref={ref}>
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate type-body">{connection.name}</span>
        {current && <CheckIcon aria-hidden className="size-4 flex-none text-primary" />}
      </span>
      <span className="truncate text-right type-meta text-muted-foreground">{routeLabel(connection)}</span>
      <ConnectionStateIcon state={state} />
    </InteractiveItem>
  </li>;
}

function ServerState({ connection, send, onLogin }: { connection: ConnectionView; send: (action: PanelAction) => void; onLogin: (name: string) => void }) {
  const busy = busyState(connection);
  const detail = stateDetail(connection) ?? connection.problem ?? (connection.state.kind === "starting" ? connection.state.detail : undefined);
  return <div className="flex flex-wrap items-center gap-2 px-2 py-1 text-muted-foreground">
    <span className="inline-block first-letter:uppercase" role="status">{detail ?? connectionStateWord(connectionState(connection))}</span>
    {connection.kind === "profile" && connection.state.kind === "stopped"
      ? <Button onClick={() => send({ action: "startProfile", name: connection.name })} size="xs" variant="secondary">Start</Button>
      : <RowActions busy={busy} connection={connection} onLogin={onLogin} send={send} />}
  </div>;
}
