import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import type { JournalEvent } from "@ragents/engine/src/domain/events";
import type { SessionHeaderContext, WorkspaceTabContext } from "@ragents/web/PluginRegistry";
import { SourceCode } from "@ragents/web/SourceCode";
import { Button, InteractiveItem, Popover, PopoverContent, SearchInput } from "@ragents/web/ui";
import { runContracts } from "@ragents/engine/src/http/contracts";
import { rpc } from "@ragents/web/rpc";
import { actorAddress, runViewFrom } from "@ragents/web/run-view";
import { statusControlClass } from "./constants";

export function JournalPanel({ active, ...context }: WorkspaceTabContext) {
  return <JournalStatus {...context} dockActive={active} />;
}

export function JournalStatus({ session, dockActive }: SessionHeaderContext & { dockActive?: boolean }) {
  const [popoverOpen, setOpen] = useState(false);
  const open = dockActive ?? popoverOpen;
  const [events, setEvents] = useState<readonly JournalEvent[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(100);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const view = runViewFrom(session.runView);
  const revision = view?.revision;
  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void rpc.call(runContracts.events, { runId: session.session.id }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setEvents(result); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, session.session.id, revision, reload]);

  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase("en-US");
    const handles = new Map(view?.actors.map((actor) => [actor.id, actorAddress(actor)]));
    return [...events].reverse().filter((event) => !search || `${handles.get(event.actorId) ?? ""} ${JSON.stringify(event)}`.toLocaleLowerCase("en-US").includes(search));
  }, [events, query, view?.actors]);
  const actors = new Map(view?.actors.map((actor) => [actor.id, actorAddress(actor)]));

  const content = (
    <div className="@container flex min-h-0 flex-1 flex-col gap-3">
      <header className="flex flex-none flex-wrap items-center gap-x-2 gap-y-1">
        <strong className="min-w-0 max-w-2/5 truncate @max-[460px]:max-w-full @max-[460px]:basis-full">{session.session.title || "Run"}</strong>
        <SearchInput className="flex-1" icon aria-label="Search journal" inputRef={searchRef} onValueChange={(value) => { setQuery(value); setLimit(100); }} placeholder="Search journal" value={query} />
        <span className="text-muted-foreground" role="status">{loading ? "Loading ..." : `${filtered.length} events`}</span>
        <Button aria-label="Refresh" onClick={() => setReload((value) => value + 1)} size="icon-sm" variant="ghost"><RefreshCw /></Button>
      </header>
      {error && <p className="flex-none wrap-anywhere text-destructive" role="alert">{error}</p>}
      <div aria-label="Journal events, newest first" className="min-h-0 flex-1 space-y-1 overflow-auto overscroll-contain">
        {!loading && !error && filtered.length === 0 && <p className="text-muted-foreground">{query ? "No matching events." : "The journal contains no events yet."}</p>}
        {filtered.slice(0, limit).map((event) => <JournalEntry actor={actors.get(event.actorId)} event={event} key={event.eventId} />)}
        {filtered.length > limit && <Button onClick={() => setLimit((value) => value + 100)} size="sm" variant="outline">Show more events</Button>}
      </div>
    </div>
  );
  if (dockActive !== undefined) return <div className="flex min-h-0 flex-1 flex-col p-2">{content}</div>;
  return <div className="flex h-full min-w-0 items-stretch">
    <InteractiveItem aria-controls={panelId} aria-expanded={open} aria-haspopup="dialog" className={statusControlClass} onClick={() => setOpen((value) => !value)} ref={buttonRef} type="button">
      Journal
    </InteractiveItem>
    <Popover open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <PopoverContent align="start" anchor={buttonRef} aria-label="Journal of the run" className="min-h-0 min-w-0 overflow-hidden" collisionPadding={8} id={panelId}
        heading="Journal" closeLabel="Close journal" onCloseClick={() => close(true)}
        initialFocus={searchRef} role="region" side="top" style={{ width: "min(900px, var(--available-width))", height: "min(480px, var(--available-height))" }}>
        {content}
      </PopoverContent>
    </Popover>
  </div>;
}

function JournalEntry({ actor, event }: { actor: string | undefined; event: JournalEvent }) {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={(toggle) => setExpanded(toggle.currentTarget.open)}>
    <InteractiveItem aria-expanded={expanded} render={<summary />}
      className="grid min-h-7 list-none grid-cols-[16px_minmax(0,1fr)_92px_114px_5ch] items-center gap-x-2 gap-y-0.5 text-left wrap-anywhere tabular-nums focus-visible:ring-inset @max-[520px]:grid-cols-[16px_minmax(0,1fr)_auto_5ch] [&::-webkit-details-marker]:hidden">
      <ChevronRight aria-hidden className={expanded ? "rotate-90 text-muted-foreground" : "text-muted-foreground"} size={14} />
      <span className="font-mono @max-[520px]:col-span-3">{event.type}</span>
      <span className="@max-[520px]:col-start-2" aria-label={event.actorId}>{actor ? `@${actor}` : event.actorId}</span>
      <time className="text-right text-muted-foreground" dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleTimeString()}</time>
      <span className="text-right text-muted-foreground">#{event.sequence}</span>
    </InteractiveItem>
    {expanded && <SourceCode className="min-w-0 overflow-auto p-2" content={JSON.stringify(event, null, 2)} language="json" path="event.json" />}
  </details>;
}
