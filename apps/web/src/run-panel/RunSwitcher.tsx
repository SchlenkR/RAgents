import { cn } from "cn";
import { ListIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { RunPanelAnchor } from "@ragents/ui/run-panel/host-contract.ts";
import type { ConnectionRun } from "../panel/contract";
import { matchesRun, RunLine, RunList } from "../panel/RunLine";
import { newestRuns } from "../run-overview";
import { Button, HeaderDropdown, HeaderLabel } from "../ui";
import { dropdownItemStyle } from "@ragents/ui/ui/dropdown-panel.ts";
import { menuItemStyle } from "@ragents/ui/ui/interaction.ts";
import { SearchInput } from "@ragents/ui/ui/search-input.tsx";

interface RunSwitcherProps {
  current: string | undefined;
  runs: readonly ConnectionRun[];
  onOpen: (id: string) => void;
  /** Without it the list ends without a way to the Runs page. */
  onAll?: () => void;
}

const runsButton = <><ListIcon /><HeaderLabel collapse="pages">Runs</HeaderLabel></>;

/** The Runs button where the host draws the menu; it opens the menu everywhere, so it never marks a page as open. */
export function HostRunsButton({ onOpen }: { onOpen: (anchor: RunPanelAnchor) => void }) {
  return <Button aria-haspopup="dialog" aria-label="Runs" onClick={({ currentTarget }) => {
    const { left, bottom } = currentTarget.getBoundingClientRect();
    onOpen({ x: left / window.innerWidth, y: bottom / window.innerHeight });
  }} variant="ghost">{runsButton}</Button>;
}

export function RunSwitcher({ current, runs, onOpen, onAll }: RunSwitcherProps) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <HeaderDropdown initialFocus={input} label="Runs" open={open} onOpenChange={setOpen} variant="search"
    trigger={<Button aria-label="Runs" variant="ghost">{runsButton}</Button>}>
    <RunSwitcherContent current={current} inputRef={input} runs={runs} onClose={() => setOpen(false)} onOpen={onOpen} onAll={onAll} />
  </HeaderDropdown>;
}

export function RunSwitcherContent({ current, inputRef, leading, runs, unavailable, notices, incomplete = false, isOwn, allLabel = "All runs", onClose, onOpen, onAll }: RunSwitcherProps & {
  inputRef: Ref<HTMLInputElement>;
  /** Stands before the search field in the same row. */
  leading?: ReactNode;
  /** Replaces search and list while the runs cannot be read. */
  unavailable?: ReactNode;
  /** Stands below the list and stays visible while the list scrolls. */
  notices?: ReactNode;
  /** Runs may be missing, so an empty list does not claim that there are none. */
  incomplete?: boolean;
  /** Splits the list: the runs of this window first, then those of the other hosts. */
  isOwn?: (run: ConnectionRun) => boolean;
  allLabel?: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase("en-US");
  const found = newestRuns(runs).filter((run) => !needle || matchesRun(run, needle));
  const shown = isOwn ? [...found.filter(isOwn), ...found.filter((run) => !isOwn(run))] : found;
  const choose = (run: ConnectionRun) => {
    onClose();
    if (run.id !== current) onOpen(run.id);
  };
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      const first = shown.find((run) => run.locked === undefined);
      if (first) choose(first);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("input, li button:not([aria-disabled=true]), [data-all-runs]")];
      const index = items.findIndex((item) => item === event.target);
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  return <div className="flex min-h-0 flex-col gap-2" onKeyDownCapture={navigate}>
    {(leading || !unavailable) && <div className="-mx-2 -mt-2 flex min-h-9 flex-none items-center gap-2 border-b border-border px-2">
      {leading}
      {!unavailable && <SearchInput aria-label="Search runs" className="min-w-[8em] flex-1" icon inputRef={inputRef} onValueChange={setQuery} placeholder="Search runs ..." plain size="sm" value={query} />}
    </div>}
    {unavailable ?? <><div className="@container/runs slim-scrollbar min-h-0 overflow-y-auto overscroll-contain">
      {shown.length === 0 ? (needle || !incomplete) && <p className="px-2 text-muted-foreground">{needle ? "No matching runs." : "No runs."}</p>
        : <RunList compact label="Runs" query={needle} runs={shown} sectionOf={isOwn && ((run) => isOwn(run) ? "This window" : "Other hosts on this computer")}>
          {(row) => <RunLine {...row} menu current={row.run.id === current} onOpen={() => choose(row.run)} />}
        </RunList>}
    </div>
    {notices}
    {onAll && <button className={cn(menuItemStyle, dropdownItemStyle, "flex cursor-pointer items-center border-0 text-left")} data-all-runs onClick={() => { onClose(); onAll(); }} type="button">
      <ListIcon aria-hidden className="size-3.5 text-muted-foreground" />{allLabel}
    </button>}</>}
  </div>;
}
