import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type FocusEvent } from "react";
import { ArrowUpRight, Terminal } from "lucide-react";
import { useAccess } from "@ragents/web/AccessContext";
import type { SessionHeaderContext, WorkspaceTabContext } from "@ragents/web/PluginRegistry";
import { DetailRow, StopButton } from "@ragents/web/ui";
import { rpc } from "@ragents/web/rpc";
import { useRunPanelHost } from "@ragents/web/run-panel/host";
import { processesContracts, type RunProcess, type RunProcessMachine, type RunProcessPort, type RunProcessSnapshot } from "../contract";
import { kindLabel, messageFrom, originText, portAction, timeText, type PortAction } from "./processes";

interface ProcessWatchState {
  snapshot: RunProcessSnapshot | undefined;
  error: string | undefined;
}

const idle: ProcessWatchState = { snapshot: undefined, error: undefined };

const portClass = "cursor-pointer text-primary tabular-nums hover:underline focus-visible:underline";

const useRunProcesses = (runId: string, active: boolean): ProcessWatchState => {
  const [state, setState] = useState<ProcessWatchState>(idle);
  useEffect(() => {
    if (!active) return;
    setState(idle);
    return rpc.subscribe(processesContracts.live, { runId }, (data) => {
      try {
        const message = messageFrom(data);
        if (message.kind === "snapshot" && message.snapshot.runId !== runId) throw new Error("The process snapshot belongs to another run");
        setState((current) => message.kind === "snapshot"
          ? { snapshot: message.snapshot, error: undefined }
          : { snapshot: current.snapshot, error: message.error });
      } catch (caught) {
        setState((current) => ({ ...current, error: caught instanceof Error ? caught.message : String(caught) }));
      }
    }, (message) => setState((current) => ({ ...current, error: message })));
  }, [active, runId]);
  return state;
};

export function IconProcess() {
  return <svg aria-hidden fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="12">
    <rect height="16" rx="2" width="18" x="3" y="4" />
    <path d="m7 9 3 3-3 3M13 15h4" />
  </svg>;
}

interface StopState { busy?: boolean; error?: string }

function PortControl({ action, port, onOpen }: { action: PortAction; port: RunProcessPort; onOpen: () => void }) {
  const address = `${port.address}:${port.port}`;
  if (action.kind === "label") return <span aria-label={action.title} className="tabular-nums">{address}</span>;
  const label = <>{address} <ArrowUpRight aria-hidden className="inline" size={12} /></>;
  return action.kind === "link"
    ? <a aria-label={action.title} className={portClass} href={action.href} rel="noreferrer" target="_blank">{label}</a>
    : <button aria-label={action.title} className={portClass} onClick={onOpen} type="button">{label}</button>;
}

function ProcessRow({ runId, machine, process, state, writable, onStop }: {
  runId: string; machine: RunProcessMachine; process: RunProcess; state?: StopState; writable: boolean; onStop: () => void;
}) {
  const host = useRunPanelHost();
  const open = (port: RunProcessPort) => host.openService({
    runId, port: port.port, workstation: machine === "server" ? null : machine.client, tunnel: processesContracts.tunnel.id,
  });
  const stop = <StopButton busy={state?.busy === true} className="@max-[500px]:col-start-3 @max-[500px]:row-start-1" disabled={!writable || state?.busy}
    label={state?.busy ? `Stopping ${process.label}` : `Stop ${process.label}`}
    onClick={onStop} size="icon-xs" />;
  const ports = process.ports.map((port) => <PortControl action={portAction(host.kind, machine, window.location.hostname, port)}
    key={`${port.address}:${port.port}`} port={port} onOpen={() => open(port)} />);
  return <div aria-label={kindLabel(process)} className="flex flex-col gap-1" data-process-id={process.id} role="group">
    <div className="grid grid-cols-[16px_116px_minmax(0,1fr)_158px_24px] items-center gap-x-2 gap-y-0.5 @max-[500px]:grid-cols-[16px_minmax(0,1fr)_24px]">
      <Terminal aria-hidden className="text-muted-foreground" size={14} />
      <strong data-slot="process-name">{process.label}</strong>
      <code className="whitespace-pre-wrap @max-[500px]:col-span-2 @max-[500px]:col-start-2">{process.command}</code>
      <div className="flex flex-col items-end gap-1 @max-[500px]:empty:hidden @max-[500px]:col-span-2 @max-[500px]:col-start-2 @max-[500px]:items-start">{ports}</div>
      {stop}
      <div className="col-span-3 col-start-2 grid grid-cols-subgrid gap-x-2 text-muted-foreground tabular-nums @max-[500px]:col-span-2 @max-[500px]:col-start-2 @max-[500px]:flex @max-[500px]:flex-wrap">
        <span>PID {process.pid}</span>
        <span>{originText(process.origin)}</span>
        <time className="text-right" dateTime={process.seenSince}>Since {timeText(process.seenSince)}</time>
      </div>
    </div>
    {machine !== "server" && process.ports.length > 0 && host.kind === "browser" && <p className="text-sm text-muted-foreground">Open these ports through the RAgents extension in VS Code on workstation {machine.label}.</p>}
    {!writable && <p className="text-sm text-muted-foreground">Stopping requires write and inspection permission.</p>}
    {state?.error && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
  </div>;
}

function ProcessHeaderContent({ runId, panel = false, active = true }: { runId: string; panel?: boolean; active?: boolean }) {
  const access = useAccess();
  const writable = access.can("runs.write") && access.can("runs.inspect");
  const state = useRunProcesses(runId, active);
  const [stops, setStops] = useState<Record<string, StopState>>({});
  const requests = useRef(new Map<string, AbortController>());
  const rootRef = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>(null);
  const fallback = useRef<HTMLElement>(null);
  const processes = state.snapshot?.processes ?? [];
  useEffect(() => {
    const active = requests.current;
    return () => { for (const controller of active.values()) controller.abort(); active.clear(); };
  }, []);
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected || document.activeElement !== document.body) return;
    const target = rootRef.current?.querySelector<HTMLElement>("button:not(:disabled), a[href]") ?? fallback.current;
    focused.current = null;
    target?.focus({ preventScroll: true });
  }, [state.snapshot]);
  const rememberFocus = (event: FocusEvent<HTMLElement>) => {
    if (!(event.target instanceof HTMLElement)) return;
    focused.current = event.target;
    const header = rootRef.current?.closest("header");
    fallback.current = [...(header?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]") ?? [])]
      .find((element) => !rootRef.current?.contains(element)) ?? null;
  };
  const stop = async (process: RunProcess) => {
    if (!writable || requests.current.has(process.id) || stops[process.id]?.busy) return;
    const controller = new AbortController();
    requests.current.set(process.id, controller);
    setStops((current) => ({ ...current, [process.id]: { busy: true } }));
    try {
      await rpc.call(processesContracts.stop, { runId, processId: process.id }, { signal: controller.signal });
    } catch (cause) {
      if (!controller.signal.aborted) setStops((current) => ({ ...current, [process.id]: { error: cause instanceof Error ? cause.message : String(cause) } }));
    } finally { requests.current.delete(process.id); }
  };
  const snapshot = state.snapshot;
  const renderProcess = (process: RunProcess) => snapshot
    ? <ProcessRow key={process.id} machine={snapshot.machine} process={process} runId={runId} state={stops[process.id]} writable={writable}
      onStop={() => { void stop(process); }} />
    : null;
  if (!panel && processes.length === 0 && state.error === undefined) return null;
  const content = <div aria-label="Processes and ports of the run" className={panel ? "@container min-h-0 flex-1 overflow-auto p-2" : "@container min-w-0"}
    ref={rootRef} onFocusCapture={rememberFocus}>
    {processes.length > 0
      ? <div className="entry-list">{processes.map(renderProcess)}</div>
      : panel && <p role="status">No active processes.</p>}
    {state.error !== undefined && <p className="wrap-anywhere text-destructive" role="alert">{state.error}</p>}
  </div>;
  return panel ? content : <DetailRow explanation="Programs started by this run, with their open ports and stop controls." label="Processes">
    {content}
  </DetailRow>;
}

export const processHeader = (): ComponentType<SessionHeaderContext> =>
  function ProcessHeader({ session }: SessionHeaderContext) {
    const access = useAccess();
    return access.can("runs.read") && access.can("ragents.processes.read")
      ? <ProcessHeaderContent key={session.session.id} runId={session.session.id} /> : null;
  };

export function ProcessesPanel({ active, session }: WorkspaceTabContext) {
  return <ProcessHeaderContent active={active} panel runId={session.session.id} />;
}
