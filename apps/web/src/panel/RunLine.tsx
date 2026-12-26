import { cn } from "cn";
import { CheckIcon, EyeIcon, FolderIcon, LockIcon, Share2Icon, Trash2Icon, UsersIcon } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { folderOf } from "../run-overview";
import { sharedWithYouLabel } from "../run-sharing";
import { Button, Checkbox, InteractiveItem, RunStateIcon, shortTime } from "../ui";
import { runStateLabel } from "@ragents/ui/ui/state-icon.tsx";
import { originLabel, type ConnectionRun, type ConnectionView } from "./contract";
import { ConfirmDialog } from "./PanelDialogs";

export const canDeleteRun = (connection: ConnectionView, run: ConnectionRun): boolean => connection.canDelete !== false && run.sharedAccess === undefined;

const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;

const matches = (value: string, query: string) => value.toLocaleLowerCase("en-US").includes(query);
export const matchesRun = (run: ConnectionRun, query: string) =>
  matches(run.title, query) || matches(run.owner ?? "", query) || (run.origin !== undefined && matches(originLabel(run.origin), query)) || (run.details ?? []).some((detail) => matches(detail.text, query));

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

interface RunRow {
  run: ConnectionRun;
  time: string;
  inline: string;
}

export function RunList({ label, runs, query, compact = false, selecting = false, sectionOf, children }: {
  label: string;
  runs: readonly ConnectionRun[];
  query: string;
  compact?: boolean;
  selecting?: boolean;
  /** Names the section of a run; the runs already come in the order of their sections. */
  sectionOf?: (run: ConnectionRun) => string;
  children: (row: RunRow) => ReactNode;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const today = now.toDateString();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  const groups = new Map<string, { count: number; common: Set<string> }>();
  const rows = runs.map((run) => {
    const folder = folderOf(run);
    const key = JSON.stringify([run.title, folder && folderName(folder.text)]);
    const details = (run.details ?? []).filter((detail) => detail !== folder).map((detail) => detail.text);
    if (run.owner) details.push(run.owner);
    const group = groups.get(key) ?? { count: 0, common: new Set(details) };
    group.count++;
    for (const value of group.common) if (!details.includes(value)) group.common.delete(value);
    groups.set(key, group);
    return { run, group, details, day: new Date(run.updatedAt).toDateString() };
  });
  const columns = selecting
    ? "grid-cols-[auto_auto_minmax(0,1fr)_fit-content(min(30%,11em))_max(3.5rem,4em)]"
    : runs.some((run) => run.origin !== undefined) ? "grid-cols-[auto_minmax(0,1fr)_fit-content(40%)_max(3.5rem,4em)]"
    : "grid-cols-[auto_minmax(0,1fr)_fit-content(min(30%,11em))_max(3.5rem,4em)]";
  return <ul aria-label={label} className={cn("grid min-w-0 gap-x-2", columns)}>
    {rows.map(({ run, group, details, day }, index) => {
      const time = compact || day === today ? shortTime(run.updatedAt, now.getTime()) : clock.format(run.updatedAt);
      const hits = query ? details.filter((value) => matches(value, query)) : [];
      const differences = group.count > 1 ? details.filter((value) => !group.common.has(value)) : [];
      const context = differences.length ? differences : details;
      const inline = hits.length ? hits : query || group.count > 1 ? context : [];
      const section = sectionOf?.(run);
      const previous = rows[index - 1];
      return <Fragment key={run.id}>
        {section !== undefined && (!previous || sectionOf?.(previous.run) !== section) && <li className="col-span-full" role="presentation">
          <h3 className={cn("type-meta mb-1 px-2 font-semibold text-muted-foreground", previous && "mt-3")}>{section}</h3>
        </li>}
        {!compact && day !== rows[index - 1]?.day && <li className="col-span-full" role="presentation">
          <h3 className="type-meta mt-3 mb-1 px-2 font-semibold text-muted-foreground">
            {day === today ? "Today" : day === yesterday ? "Yesterday" : date.format(run.updatedAt)}
          </h3>
        </li>}
        {children({ run, time, inline: inline.join(" / ") })}
      </Fragment>;
    })}
  </ul>;
}

export function RunLine({ run, time, inline, current, menu = false, selecting = false, selectable = true, selected, onOpen, onToggle, onShare, sharingOpen = false, onDelete, children }: RunRow & {
  selecting?: boolean;
  current?: boolean;
  /** An option of a dropdown: the fill of the row alone shows the focus. */
  menu?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onOpen: () => void;
  onToggle?: () => void;
  onShare?: () => void;
  sharingOpen?: boolean;
  onDelete?: () => void;
  children?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const locked = run.locked !== undefined ? `Locked: ${run.locked}` : undefined;
  const toggling = selecting && selectable;
  const disabled = locked !== undefined && !toggling;
  const actions = !selecting && (onShare || onDelete);
  const folder = folderOf(run);
  const share = run.sharedAccess !== undefined ? sharedWithYouLabel(run.sharedAccess) : run.shared ? "Shared" : undefined;
  const ShareIcon = run.sharedAccess === "read" ? EyeIcon : UsersIcon;
  const description = [
    locked ?? runStateLabel(run.state, run.pendingActions, run.notice), share, run.origin && `Host: ${originLabel(run.origin)}`,
    run.owner && `Owner: ${run.owner}`, ...(run.details ?? []).map((detail) => `${detail.label}: ${detail.text}`),
    date.format(run.updatedAt), clock.format(run.updatedAt),
  ].filter(Boolean).join(" / ");
  return <li aria-current={current || undefined} className={cn("group/run col-span-full grid min-w-0 grid-cols-subgrid items-center rounded-md px-2",
    selected ? "bg-selected" : "hover:bg-hover focus-within:bg-hover")}>
    {selecting && (selectable
      ? <Checkbox aria-label={`Select ${run.title}`} checked={selected === true} onCheckedChange={() => onToggle?.()} />
      : <span aria-hidden />)}
    <InteractiveItem aria-pressed={toggling ? selected === true : undefined} aria-disabled={disabled}
      aria-description={description} aria-label={run.title}
      className={cn("row-start-1 grid min-h-[28px] min-w-0 grid-cols-subgrid items-center rounded-md border-0 py-0.5 text-left hover:bg-transparent",
        menu && "focus-visible:ring-0 focus-visible:ring-offset-0",
        selecting ? "col-[2/-1]" : "col-span-full", locked && "*:opacity-50 aria-disabled:pointer-events-auto aria-disabled:opacity-100")}
      onClick={toggling ? onToggle : disabled ? undefined : onOpen}>
      {locked ? <span className="flex text-destructive" aria-label={locked}><LockIcon aria-hidden className="size-3.5" /></span>
        : <RunStateIcon notice={run.notice} open={run.pendingActions} state={run.state} />}
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0">
          <span className={cn("block truncate type-body", menu && current && "font-medium")}>{run.title}</span>
          {locked && <span className="block type-meta wrap-anywhere text-destructive">{locked}</span>}
        </span>
        {current && <CheckIcon aria-hidden className="size-4 flex-none text-primary" />}
        {share && <span className="flex flex-none text-muted-foreground" aria-label={share}><ShareIcon aria-hidden className="size-3.5" /><span className="sr-only">{share}</span></span>}
        {inline && <span data-cell="details" className="type-meta max-w-[45%] shrink-0 truncate text-muted-foreground">{inline}</span>}
      </span>
      {run.origin !== undefined ? <span data-cell="origin" className="type-meta min-w-0 truncate pr-px text-muted-foreground">{run.origin.profile}<span className="@max-[420px]/runs:hidden">, {run.origin.place}</span></span>
        : <span data-cell="folder" className="type-meta flex min-w-0 items-center gap-1 text-muted-foreground" aria-label={folder && `${folder.label}: ${folder.text}`}>
          {folder && <><FolderIcon aria-hidden className="size-3 flex-none" /><span className="truncate">{folderName(folder.text)}</span></>}
        </span>}
      <span data-cell="time" className={cn("type-meta text-right whitespace-nowrap text-muted-foreground tabular-nums",
        actions && "group-hover/run:invisible group-focus-within/run:invisible pointer-coarse:invisible", actions && sharingOpen && "invisible")}>{time}</span>
    </InteractiveItem>
    {actions && <span className={cn("col-[-2/-1] row-start-1 flex justify-end", !sharingOpen &&
      "pointer-events-none opacity-0 group-hover/run:pointer-events-auto group-hover/run:opacity-100 group-focus-within/run:pointer-events-auto group-focus-within/run:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100")} data-cell="share">
      {onShare && <Button aria-controls={sharingOpen ? "run-sharing-dropdown" : undefined} aria-expanded={sharingOpen} aria-haspopup="dialog" aria-label={`Share ${run.title}`} className={cn("text-muted-foreground", sharingOpen && "relative z-[110]")} data-share-run={run.id} onClick={onShare} size="icon-sm" aria-description="Share ..." type="button" variant="ghost"><Share2Icon /></Button>}
      {onDelete && <Button aria-label={`Delete ${run.title}`} className="text-muted-foreground hover:text-destructive" onClick={() => setConfirming(true)} size="icon-sm" aria-description="Delete run ..." type="button" variant="ghost"><Trash2Icon /></Button>}
    </span>}
    {confirming && onDelete && <ConfirmDialog confirmLabel="Delete" onClose={() => setConfirming(false)}
      onConfirm={() => { setConfirming(false); onDelete(); }} title="Delete one run?">
      The run "{run.title}" is removed from its server along with its journal. This cannot be undone.
    </ConfirmDialog>}
    {children}
  </li>;
}
