import { useEffect, useMemo, useState } from "react";
import {
  activeActivity,
  activitySourceFrom,
  elapsedLabel,
  type ActivityEntry,
} from "./activity";
import { RunStateIcon } from "@ragents/web/ui";
import type { SessionHeaderContext } from "@ragents/web/PluginRegistry";

const kindLabels: Readonly<Record<ActivityEntry["kind"], string>> = {
  tool: "Tool",
  turn: "Turn",
};

export function ActivityHeader({ session }: SessionHeaderContext) {
  const state = useMemo(
    () => activeActivity(activitySourceFrom(session.runView)),
    [session.runView],
  );
  const active = state.entries.length > 0;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  if (!active) return null;

  return (
    <div aria-label="What is running right now" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-2 gap-y-1" role="status">
      {state.entries.map((entry) => {
        const elapsed = elapsedLabel(entry.startedAt, now);
        return (
          <div className="col-span-full grid min-h-7 grid-cols-subgrid items-center" data-kind={entry.kind} key={entry.id}>
            <RunStateIcon state="running" />
            <span className="wrap-anywhere" data-slot="activity-name">{entry.label}</span>
            <span className="min-w-14 text-muted-foreground">{kindLabels[entry.kind]}</span>
            {elapsed && <span aria-label={`Elapsed time ${elapsed}`} className="min-w-12 text-right whitespace-nowrap text-muted-foreground tabular-nums" data-slot="activity-elapsed">{elapsed}</span>}
          </div>
        );
      })}
      {state.hidden > 0 && (
        <p className="col-span-full text-muted-foreground">{state.hidden} more steps are running.</p>
      )}
    </div>
  );
}
