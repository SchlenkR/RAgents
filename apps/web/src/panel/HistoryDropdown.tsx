import { useRef, useState } from "react";
import { RunSwitcherContent } from "../run-panel/RunSwitcher";
import { Button, ConnectionStateIcon, HeaderDropdown, OverflowTabs, OverflowTabsList } from "../ui";
import { connectionStateWord } from "../ui/state-vocabulary";
import { RowActions } from "./ConnectionsPage";
import { busyState, connectionState, stateDetail } from "./connection-state";
import type { ConnectionView, PanelAction, PanelHistory } from "./contract";
import { LoginDialog } from "./PanelDialogs";

/** The runs of every configured server, one tab per server, at the top edge of the view. */
export function HistoryDropdown({ history, send, onClose }: {
  history: PanelHistory;
  send: (action: PanelAction) => void;
  onClose: () => void;
}) {
  const { connections } = history.state;
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState(history.current?.connection);
  const [login, setLogin] = useState<string>();
  const connection = connections.find(({ name }) => name === chosen) ?? connections[0];
  const signingIn = connections.find(({ name }) => name === login);
  if (signingIn) return <LoginDialog connection={signingIn} onClose={() => setLogin(undefined)} send={send} />;
  return <HeaderDropdown anchor={() => ({ contextElement: document.body, getBoundingClientRect: () => new DOMRect(0, 0, window.innerWidth, 0) })}
    initialFocus={input} label="Runs" onOpenChange={(open) => { if (!open) onClose(); }} open variant="search">
    {connections.length > 1 && connection && <OverflowTabs className="flex-none" onValueChange={setChosen} value={connection.name}>
      <OverflowTabsList aria-label="Servers" items={connections.map((item) => ({
        value: item.name,
        label: item.name,
        ...(item.state.kind === "connected" ? {} : { icon: <ConnectionStateIcon state={connectionState(item)} /> }),
      }))} />
    </OverflowTabs>}
    {connection === undefined ? <p className="px-2 text-muted-foreground">No server set up.</p>
      : connection.state.kind === "connected"
        ? <RunSwitcherContent current={history.current?.connection === connection.name ? history.current.runId : undefined} inputRef={input} key={connection.name}
          onAll={() => send({ action: "showRuns", name: connection.name })} onClose={onClose}
          onOpen={(runId) => send({ action: "openRun", name: connection.name, runId })} runs={connection.runs} />
        : <ServerState connection={connection} onLogin={setLogin} send={send} />}
  </HeaderDropdown>;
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
