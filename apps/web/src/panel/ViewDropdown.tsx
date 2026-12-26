import { cn } from "cn";
import { CheckIcon, FolderIcon, LaptopIcon, ServerIcon, SettingsIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { RunPanelAnchor } from "@ragents/ui/run-panel/host-contract.ts";
import { RunSwitcherContent } from "../run-panel/RunSwitcher";
import { Button, ConnectionStateIcon, HeaderDropdown, OverflowTabs, OverflowTabsList } from "../ui";
import { dropdownItemStyle, dropdownSeparatorStyle } from "@ragents/ui/ui/dropdown-panel.ts";
import { menuItemStyle } from "@ragents/ui/ui/interaction.ts";
import { connectionStateWord } from "@ragents/ui/ui/state-vocabulary.ts";
import { RowActions } from "./ConnectionsPage";
import { busyState, busyStep, connectionState, routeLabel, stateDetail } from "./connection-state";
import { originLabel, type ConnectionView, type LocalHostView, type PanelAction, type PanelDropdown } from "./contract";
import { LoginDialog } from "./PanelDialogs";

interface ViewDropdownProps {
  dropdown: PanelDropdown;
  send: (action: PanelAction) => void;
  onClose: () => void;
}

export function ViewDropdown(props: ViewDropdownProps) {
  return props.dropdown.kind === "runs" ? <RunsDropdown {...props} /> : <ServersDropdown {...props} />;
}

// The buttons lie outside the page, at the right end of the view's title bar; the dropdown opens right below them.
const belowTitleButtons = () => ({ contextElement: document.body, getBoundingClientRect: () => new DOMRect(window.innerWidth - 8, 0, 0, 0) });

const belowFrameButton = ({ x, y }: RunPanelAnchor) => () => ({ contextElement: document.body, getBoundingClientRect: () => {
  const { left, top, width, height } = document.getElementById("frame")!.getBoundingClientRect();
  return new DOMRect(left + x * width, top + y * height, 0, 0);
} });

function TitleDropdown({ label, variant, initialFocus, button, onClose, children }: {
  label: string;
  variant: "search" | "menu";
  initialFocus: RefObject<HTMLElement | null>;
  /** The button in the server's interface below which it opens instead. */
  button?: RunPanelAnchor;
  onClose: () => void;
  children: ReactNode;
}) {
  return <HeaderDropdown align={button ? "start" : "end"} anchor={button ? belowFrameButton(button) : belowTitleButtons} initialFocus={initialFocus} label={label}
    onOpenChange={(open) => { if (!open) onClose(); }} open variant={variant}>{children}</HeaderDropdown>;
}

// Names of configured servers are trimmed, so this tab never collides with one.
const LOCAL_TAB = " local";

/** The runs of this computer in one tab, then one tab per configured remote server. */
function RunsDropdown({ dropdown, send, onClose }: ViewDropdownProps) {
  const { state: { connections, localHosts = [] }, current } = dropdown;
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState(current?.connection);
  const [login, setLogin] = useState<string>();
  const servers = connections.filter(({ kind }) => kind === "server");
  const connection = servers.find(({ name }) => name === chosen) ?? (localHosts.length === 0 ? servers[0] : undefined);
  const signingIn = connections.find(({ name }) => name === login);
  if (signingIn) return <LoginDialog connection={signingIn} onClose={() => setLogin(undefined)} send={send} />;
  const tabs = localHosts.length + servers.length > 0 && <OverflowTabs className="contents" onValueChange={setChosen} value={connection?.name ?? LOCAL_TAB}>
    <OverflowTabsList aria-label="Servers" fit items={[
      ...(localHosts.length > 0 ? [{ value: LOCAL_TAB, label: "Local", icon: <LaptopIcon aria-hidden className="size-3.5" /> }] : []),
      ...servers.map((item) => ({
        value: item.name,
        label: item.name,
        icon: item.state.kind === "connected" ? <ServerIcon aria-hidden className="size-3.5" /> : <ConnectionStateIcon state={connectionState(item)} />,
      })),
    ]} listClassName="h-9" />
  </OverflowTabs>;
  return <TitleDropdown button={dropdown.anchor} initialFocus={input} label="Runs" onClose={onClose} variant="search">
    {connection ? <RunSwitcherContent current={current?.connection === connection.name ? current.runId : undefined} inputRef={input} leading={tabs}
      onAll={() => send({ action: "showRuns", name: connection.name })} onClose={onClose}
      onOpen={(runId) => send({ action: "openRun", name: connection.name, runId })} runs={connection.runs}
      unavailable={connection.state.kind === "connected" ? undefined : <ServerState connection={connection} onLogin={setLogin} send={send} />} />
      : localHosts.length > 0 ? <LocalRuns connections={connections} current={current} hosts={localHosts} inputRef={input} leading={tabs}
        onClose={onClose} onLogin={setLogin} send={send} />
        : <p className="px-2 text-muted-foreground">No server set up.</p>}
  </TitleDropdown>;
}

/** The runs of every local host in one list, those of this window's own hosts first; run ids are only unique within a host. */
function LocalRuns({ hosts, connections, current, inputRef, leading, send, onClose, onLogin }: {
  hosts: readonly LocalHostView[];
  connections: readonly ConnectionView[];
  current: PanelDropdown["current"];
  inputRef: RefObject<HTMLInputElement | null>;
  leading: ReactNode;
  send: (action: PanelAction) => void;
  onClose: () => void;
  onLogin: (name: string) => void;
}) {
  const profiles = connections.filter(({ kind }) => kind === "profile");
  const allRuns = profiles.find(({ name }) => name === current?.connection) ?? profiles[0];
  const rows = hosts.flatMap((host) => (host.runs ?? []).map((run) => ({ host, run, key: `${host.key} ${run.id}` })));
  const open = (key: string) => {
    const { host, run } = rows.find((row) => row.key === key)!;
    const connected = profiles.find(({ name, state }) => host.connections.includes(name) && state.kind === "connected");
    const name = connected?.name ?? host.connections[0];
    if (name !== undefined) send({ action: "openRun", name, runId: run.id });
    else if (host.pid !== undefined) send({ action: "openLocalRun", pid: host.pid, runId: run.id });
  };
  const own = new Set(rows.filter(({ host }) => host.connections.length > 0).map(({ key }) => key));
  const unreadable = hosts.filter(({ runError }) => runError !== undefined);
  const unconnected = profiles.filter(({ state }) => state.kind !== "connected");
  return <RunSwitcherContent
    current={rows.find(({ host, run }) => run.id === current?.runId && (host.key === current.connection || host.connections.includes(current.connection)))?.key}
    incomplete={hosts.some(({ runs }) => runs === undefined)} isOwn={own.size < rows.length ? ({ id }) => own.has(id) : undefined} inputRef={inputRef} leading={leading}
    notices={unreadable.length + unconnected.length > 0 && <div className="grid min-w-0 flex-none gap-1">
      {unreadable.map(({ key, origin, runError }) => <p className="px-2 py-1 wrap-anywhere text-muted-foreground" key={key}>{originLabel(origin)}: {runError}</p>)}
      {unconnected.map((profile) => <ServerState connection={profile} key={profile.name} named onLogin={onLogin} send={send} />)}
    </div>}
    onClose={onClose} onOpen={open} runs={rows.map(({ host, run, key }) => ({ ...run, id: key, origin: host.origin, details: undefined }))}
    {...(allRuns ? { allLabel: `All runs of ${allRuns.name}`, onAll: () => send({ action: "showRuns", name: allRuns.name }) } : {})} />;
}

function ServersDropdown({ dropdown, send, onClose }: ViewDropdownProps) {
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
  return <TitleDropdown initialFocus={first} label="Switch server" onClose={onClose} variant="menu">
    <div className="grid min-w-0" onKeyDown={move}>
      {connections.length > 0 && <ul aria-label="Servers" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_fit-content(55%)_auto]">
        {connections.map((connection) => <ServerLine connection={connection} current={connection.name === current?.connection} key={connection.name}
          onChoose={() => choose({ action: "selectEnvironment", name: connection.name })} ref={connection.name === focused ? first : undefined} />)}
      </ul>}
      {connections.length > 0 && <div className={dropdownSeparatorStyle} role="presentation" />}
      <button className={cn(menuItemStyle, dropdownItemStyle, "flex cursor-pointer items-center text-left")} onClick={() => choose({ action: "page", page: "connections" })}
        ref={focused === undefined ? first : undefined} type="button">
        <SettingsIcon aria-hidden className="size-4 text-muted-foreground" />Manage servers
      </button>
    </div>
  </TitleDropdown>;
}

function ServerLine({ connection, current, onChoose, ref }: {
  connection: ConnectionView;
  current: boolean;
  onChoose: () => void;
  ref: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const state = connectionState(connection);
  const Icon = connection.kind === "profile" ? FolderIcon : ServerIcon;
  return <li aria-current={current || undefined} className="col-span-full grid min-w-0 grid-cols-subgrid">
    <button aria-description={`${connectionStateWord(state)} / ${connection.address}`} aria-label={connection.name}
      className={cn(menuItemStyle, dropdownItemStyle, "col-span-full grid min-w-0 cursor-pointer grid-cols-subgrid items-center text-left", current && "font-medium")} onClick={onChoose} ref={ref} type="button">
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate">{connection.name}</span>
        {current && <CheckIcon aria-hidden className="size-4 flex-none text-primary" />}
      </span>
      <span className="truncate text-right type-meta font-normal text-muted-foreground">{routeLabel(connection)}</span>
      <ConnectionStateIcon state={state} />
    </button>
  </li>;
}

function ServerState({ connection, named = false, send, onLogin }: {
  connection: ConnectionView;
  /** Among other servers the line names its own. */
  named?: boolean;
  send: (action: PanelAction) => void;
  onLogin: (name: string) => void;
}) {
  const busy = busyState(connection);
  const state = connectionState(connection);
  const detail = stateDetail(connection) ?? connection.problem ?? busyStep(connection) ?? connectionStateWord(state);
  return <div className="flex flex-wrap items-center gap-2 px-2 py-1 text-muted-foreground">
    {named ? <span className="flex min-w-0 items-center gap-2">
      <ConnectionStateIcon state={state} /><span className="min-w-0 wrap-anywhere" role={busy ? undefined : "status"}>{connection.name}: {detail}</span>
    </span> : <span className="inline-block first-letter:uppercase" role={busy ? undefined : "status"}>{detail}</span>}
    {connection.kind === "profile" && connection.state.kind === "stopped"
      ? <Button onClick={() => send({ action: "startProfile", name: connection.name })} size="xs" variant="secondary">Start</Button>
      : <RowActions busy={busy} connection={connection} onLogin={onLogin} send={send} />}
  </div>;
}
