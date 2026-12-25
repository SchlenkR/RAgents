import {
  CircleAlertIcon, CircleCheckIcon, CircleEllipsisIcon, CircleIcon, CircleSlashIcon, CircleXIcon, LoaderCircleIcon, LockIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "cn";
import { connectionStateWord, runStateWord, type ConnectionStateName, type RunStateName } from "./state-vocabulary";

interface Mark {
  readonly Icon: ComponentType<{ className?: string; fill?: string }>;
  readonly tone: string;
  readonly filled?: boolean;
  readonly spinning?: boolean;
}

/** Active is running, warning is waiting or stopped, success is completed, danger is broken; the stop glyph stays an action. */
const RUN_MARKS: Record<RunStateName, Mark> = {
  running: { Icon: LoaderCircleIcon, tone: "text-active", spinning: true },
  waiting: { Icon: CircleEllipsisIcon, tone: "text-warning" },
  stopped: { Icon: CircleSlashIcon, tone: "text-warning" },
  idle: { Icon: CircleIcon, tone: "text-muted-foreground" },
  ended: { Icon: CircleCheckIcon, tone: "text-success" },
  failed: { Icon: CircleXIcon, tone: "text-destructive" },
  cancelled: { Icon: CircleSlashIcon, tone: "text-muted-foreground opacity-70" },
};

const CONNECTION_MARKS: Record<ConnectionStateName, Mark> = {
  connected: { Icon: CircleIcon, tone: "text-success", filled: true },
  ready: { Icon: CircleIcon, tone: "text-success", filled: true },
  starting: { Icon: LoaderCircleIcon, tone: "text-info", spinning: true },
  "login-required": { Icon: LockIcon, tone: "text-warning" },
  unreachable: { Icon: CircleSlashIcon, tone: "text-destructive" },
  stopped: { Icon: CircleIcon, tone: "text-muted-foreground" },
  failed: { Icon: CircleAlertIcon, tone: "text-destructive" },
  forbidden: { Icon: LockIcon, tone: "text-destructive" },
};

export const runStateTone = (state: RunStateName): string => RUN_MARKS[state].tone;

export const connectionStateTone = (state: ConnectionStateName): string => CONNECTION_MARKS[state].tone;

const markClass = "inline-flex flex-none items-center gap-1";

const NOTICE_WORDS = { unseen: "not viewed yet", updated: "new activity" } as const;

export const runStateLabel = (state: RunStateName, open: number, notice?: "unseen" | "updated") =>
  notice ? `${runStateWord(state, open)}, ${NOTICE_WORDS[notice]}` : runStateWord(state, open);

export function RunStateIcon({ state, open = 0, notice, className }: { state: RunStateName; open?: number; notice?: "unseen" | "updated"; className?: string }) {
  const mark = RUN_MARKS[state];
  const word = runStateLabel(state, open, notice);
  const Icon = mark.Icon;
  return <span className={cn(markClass, mark.tone, className)} aria-label={word}>
    <span className="relative inline-flex">
      <Icon className={cn("size-3.5", mark.spinning && "animate-spin motion-reduce:animate-none")} />
      {notice && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-info ring-1 ring-background" />}
    </span>
    {state === "waiting" && open > 0 && <span aria-hidden className="text-sm font-semibold tabular-nums">{open}</span>}
    <span className="sr-only">{word}</span>
  </span>;
}

export function ConnectionStateIcon({ state, className }: { state: ConnectionStateName; className?: string }) {
  const mark = CONNECTION_MARKS[state];
  const word = connectionStateWord(state);
  const Icon = mark.Icon;
  return <span className={cn(markClass, mark.tone, className)} aria-label={word}>
    <Icon className={cn("size-3.5", mark.spinning && "animate-spin motion-reduce:animate-none")} {...(mark.filled ? { fill: "currentColor" } : {})} />
    <span className="sr-only">{word}</span>
  </span>;
}
