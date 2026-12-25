import { FolderIcon, KeyIcon, PencilIcon, PlusIcon, ServerIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { hostProgressShare } from "@ragents/engine/src/runtime/host-progress";
import { Button, ConnectionStateIcon } from "../ui";
import { SectionHeading } from "@ragents/ui/ui/SectionLabel.tsx";
import { busyState, busyStep, connectionState, kindLabel, stateDetail } from "./connection-state";
import type { ConnectionView, PanelAction, PanelState } from "./contract";
import type { PanelPageProps } from "./page-props";
import { ConfirmDialog, ConnectionDialog, LoginDialog } from "./PanelDialogs";
import { WorkstationSecrets } from "./WorkstationSecrets";
import { PanelHeader } from "./PanelHeader";

const fileNameOf = (address: string): string => address.split(/[/\\]/).pop() ?? address;

type OtherHost = NonNullable<PanelState["otherHosts"]>[number];

/** The extension starts a local profile itself; only a server by address knows connect, disconnect, and sign-in. */
export function RowActions({ connection, busy, send, onLogin }: {
  connection: ConnectionView;
  busy: boolean;
  send: (action: PanelAction) => void;
  onLogin: (name: string) => void;
}) {
  const state = connection.state.kind;
  const profile = connection.kind === "profile";
  const missing = connection.missingEnvironment;
  if (missing) {
    return <>
      <Button aria-label={`Set value for ${missing.variable} and restart ${connection.name}`} disabled={busy}
        onClick={() => send({ action: "setSecret", name: missing.variable, connection: connection.name })} size="xs"><KeyIcon data-icon="inline-start" />Set value</Button>
      <Button disabled={busy} onClick={() => send({ action: "retry", name: connection.name })} size="xs" variant="secondary">Retry</Button>
    </>;
  }
  if (state === "login-required" || state === "forbidden") return <Button disabled={busy} onClick={() => onLogin(connection.name)} size="xs" variant="secondary">Sign in</Button>;
  if (state === "unreachable" || state === "failed") return <Button disabled={busy} onClick={() => send({ action: "retry", name: connection.name })} size="xs" variant="secondary">Retry</Button>;
  if (profile) return null;
  if (state === "connected") return <Button disabled={busy} onClick={() => send({ action: "disconnect", name: connection.name })} size="xs" variant="ghost">Disconnect</Button>;
  if (state === "stopped") return <Button disabled={busy} onClick={() => send({ action: "connect", name: connection.name })} size="xs" variant="secondary">Connect</Button>;
  return null;
}

const rowStyle = "relative grid items-center gap-x-2 border-b border-border py-1";
const rowsStyle = "border-t border-border";

/** Lies on the rule below the row: filled to the downloaded share, a moving segment while no size is known. */
function ProgressLine({ label, share }: { label: string; share: number | undefined }) {
  return <div aria-label="Progress" aria-valuenow={share === undefined ? undefined : Math.round(share)} aria-valuetext={label}
    className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden" role="progressbar">
    <span className={cn("block h-full bg-info", share === undefined
      ? "w-[35%] animate-progress-sweep motion-reduce:animate-none motion-reduce:mx-auto"
      : "transition-[width] duration-200 motion-reduce:transition-none")} style={share === undefined ? undefined : { width: `${share}%` }} />
  </div>;
}

/** The second line of a row: the current step, the reason of a failure, or where the server is. The state icon stands here while it explains the text. */
function ConnectionLine({ connection }: { connection: ConnectionView }) {
  const step = busyStep(connection);
  const reason = stateDetail(connection);
  const icon = <span className="flex h-[1lh] flex-none items-center"><ConnectionStateIcon state={connectionState(connection)} /></span>;
  const text = "min-w-0 [overflow-wrap:anywhere]";
  if (step !== undefined) {
    const fetching = connection.state.kind === "starting" && connection.state.progress?.kind === "fetching";
    return <span className="flex min-w-0 gap-1 type-meta tabular-nums">{icon}<span className={text} role={fetching ? undefined : "status"}>{step}</span></span>;
  }
  if (reason !== undefined) return <span className="flex min-w-0 gap-1 type-meta text-destructive">{icon}<span className={text} role="alert">{reason}</span></span>;
  if (connection.problem !== undefined) return <span className={cn(text, "type-meta text-destructive")} role="alert">{connection.problem}</span>;
  return <span aria-label={connection.address} className={cn(text, "type-meta text-muted-foreground")}>
    {connection.kind === "profile" ? fileNameOf(connection.address) : connection.address}
  </span>;
}

function ConnectionRow({ connection, send, onEdit, onLogin, onRemove }: {
  connection: ConnectionView;
  send: (action: PanelAction) => void;
  onEdit: (name: string) => void;
  onLogin: (name: string) => void;
  onRemove: (name: string) => void;
}) {
  const busy = busyState(connection);
  const step = busyStep(connection);
  const notice = connection.versionNotice;
  const profile = connection.kind === "profile";
  const explained = step !== undefined || stateDetail(connection) !== undefined;
  return <li className={cn(rowStyle, "grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-y-1 @[480px]/panel:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto]")}>
    <span aria-hidden className="grid size-4 place-items-center text-muted-foreground">
      {profile ? <FolderIcon className="size-4" /> : <ServerIcon className="size-4" />}
    </span>
    <span className="grid min-w-0 gap-0.5">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <strong className="min-w-0 font-semibold">{connection.name}</strong>
        <span className="flex-none type-meta text-muted-foreground">{kindLabel(connection)}</span>
      </span>
      <ConnectionLine connection={connection} />
    </span>
    <span className="col-start-3 row-start-1 grid size-4 place-items-center @max-[479px]/panel:empty:hidden @[480px]/panel:col-start-4">
      {!explained && <ConnectionStateIcon state={connectionState(connection)} />}
    </span>
    <span className={cn("col-[2/-1] row-start-2 flex flex-wrap items-center justify-end gap-1 @[480px]/panel:col-[3/4] @[480px]/panel:row-start-1",
      profile ? "empty:hidden" : "@max-[479px]/panel:min-h-(--spacing-control-xs)")}>
      <RowActions busy={busy} connection={connection} onLogin={onLogin} send={send} />
      {connection.savedLogin && <Button disabled={busy} onClick={() => send({ action: "logout", name: connection.name })} size="xs" variant="ghost">Sign out</Button>}
    </span>
    <span className="col-start-4 row-start-1 flex items-center gap-1 @[480px]/panel:col-start-5">
      <Button onClick={() => onEdit(connection.name)} aria-label="Edit" size="icon-sm" variant="ghost"><PencilIcon /></Button>
      <Button aria-label={`Remove ${connection.name}`} onClick={() => onRemove(connection.name)} size="icon-sm" variant="ghost"><Trash2Icon /></Button>
    </span>
    {notice && <p className={cn("col-[2/-1] type-body [overflow-wrap:anywhere]", notice.level === "error" ? "text-destructive" : "text-warning")} data-notice={notice.level} role={notice.level === "error" ? "alert" : "status"}>{notice.text}</p>}
    <WorkstationSecrets className="col-[2/-1]" connection={connection} send={send} />
    {step !== undefined && <ProgressLine label={step} share={connection.state.kind === "starting" ? hostProgressShare(connection.state.progress) : undefined} />}
  </li>;
}

function OtherHostRow({ host }: { host: OtherHost }) {
  return <li className={cn(rowStyle, "grid-cols-[auto_minmax(0,1fr)_auto]")}>
    <FolderIcon aria-hidden className="size-4 text-muted-foreground" />
    <span className="grid min-w-0 gap-0.5">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <strong className="min-w-0 font-semibold">{host.profile}</strong>
        <span className="flex-none type-meta text-muted-foreground">{host.kind}</span>
      </span>
      <span aria-description={host.folders.join(", ") || undefined} className="min-w-0 type-meta text-muted-foreground [overflow-wrap:anywhere]">
        {[...host.folders.map(fileNameOf), host.version].join(" / ")}
      </span>
    </span>
    <span className="type-meta text-muted-foreground">{host.runningTurns === undefined ? "Turns unavailable" : `${host.runningTurns} active turns`}</span>
  </li>;
}

/** Names from ragents.hostEnvironment with no saved value; without it the local host starts without this environment variable. */
function MissingSecrets({ names, send }: { names: readonly string[]; send: (action: PanelAction) => void }) {
  return <section className="grid grid-cols-1 gap-3">
    <SectionHeading title="Missing values" />
    <p className="type-body text-muted-foreground">
      VS Code has no stored value for these names in ragents.hostEnvironment for local hosts.
    </p>
    <ul className="grid grid-cols-1">
      {names.map((name) => <li className="flex items-center gap-2 border-b border-border-soft px-1 py-3 last:border-b-0" key={name}>
        <KeyIcon aria-hidden className="size-4 flex-none text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate type-code" aria-label={name}>{name}</span>
        <Button aria-label={`Set value for ${name}`} onClick={() => send({ action: "setSecret", name })} size="xs" variant="secondary">Set value</Button>
      </li>)}
    </ul>
  </section>;
}

/** The setup: the servers as rows, behind them the dialogs to create, edit, sign in, and remove. */
export function ConnectionsPage({ state, send }: PanelPageProps) {
  const [dialog, setDialog] = useState<{ kind: "new" } | { kind: "edit"; name: string }>();
  const [login, setLogin] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const editing = dialog?.kind === "edit" ? state.connections.find((connection) => connection.name === dialog.name) : undefined;
  const loginConnection = state.connections.find((connection) => connection.name === login);
  const open = dialog?.kind === "new" || editing !== undefined;
  const reported = new Set(state.connections.map((item) => item.missingEnvironment?.variable));
  const missingSecrets = (state.missingSecrets ?? []).filter((name) => !reported.has(name));
  return <div className="grid grid-cols-1 gap-8">
    <div className="grid grid-cols-1 gap-3">
      <PanelHeader send={send} title="Servers">
        <Button aria-label="Open setting" onClick={() => send({ action: "settingsFile" })} size="sm" aria-description="Open setting (settings.json)" variant="ghost">
          <SettingsIcon data-icon="inline-start" /><span className="hidden @[360px]/panel:inline">settings.json</span>
        </Button>
        <Button onClick={() => setDialog({ kind: "new" })} size="sm"><PlusIcon data-icon="inline-start" />New server</Button>
      </PanelHeader>
      {state.problem && <p className="type-body text-destructive [overflow-wrap:anywhere]" role="alert">{state.problem}</p>}
      <section className="grid grid-cols-1 gap-2">
        {state.connections.length === 0
          ? <p className="type-body text-muted-foreground">No server yet.</p>
          : <ul className={rowsStyle}>
            {state.connections.map((connection) => <ConnectionRow connection={connection} key={connection.name} onEdit={(name) => setDialog({ kind: "edit", name })} onLogin={setLogin} onRemove={setRemoving} send={send} />)}
          </ul>}
      </section>
    </div>
    <section className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="Other local hosts" />
        <Button onClick={() => send({ action: "refreshHosts" })} size="xs" variant="ghost">Refresh</Button>
      </div>
      {state.otherHosts?.length ? <ul className={rowsStyle}>
        {state.otherHosts.map((host) => <OtherHostRow host={host} key={host.pid} />)}
      </ul> : <p className="type-body text-muted-foreground">{state.otherHosts ? "No other hosts." : "Checking local hosts ..."}</p>}
    </section>
    {missingSecrets.length > 0 && <MissingSecrets names={missingSecrets} send={send} />}
    {open && <ConnectionDialog connection={editing} key={editing?.name ?? "new"} onClose={() => setDialog(undefined)} send={send} state={state} />}
    {loginConnection && <LoginDialog connection={loginConnection} onClose={() => setLogin(undefined)} send={send} />}
    {removing !== undefined && <ConfirmDialog confirmLabel="Remove" onClose={() => setRemoving(undefined)}
      onConfirm={() => { send({ action: "remove", name: removing }); setRemoving(undefined); }} title={`Remove ${removing}?`}>
      The server is removed from ragents.connections. Saved credentials and workstation secrets are lost. Runs on the server stay where they are.
    </ConfirmDialog>}
  </div>;
}
