import { PlayIcon, PlusIcon, SlidersHorizontalIcon } from "lucide-react";
import { canStartEntry, type AccessContext } from "../../../packages/ragents/src/access";
import type { ConnectionEntry } from "./panel/contract";
import type { PluginRegistry } from "./PluginRegistry";
import { Spinner } from "./ui";
import { focusRing } from "./ui/interaction";

const NEW_CHAT = { title: "New chat", description: "Empty run; the task takes shape in the chat." };

const tileClass = `group/tile flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-card @max-[640px]/templates:gap-0.5 @max-[640px]/templates:p-2 ${focusRing}`
  + " enabled:hover:border-border-strong enabled:hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_6%)] disabled:not-aria-busy:opacity-60"
  + " aria-busy:border-border-strong aria-busy:bg-[color-mix(in_srgb,var(--card),var(--foreground)_6%)]";

/** One Start page item: title, description and a top-right action; run scripts in a run use it too. */
export function StartTile({ title, description, action, standard, disabled, starting = false, fill = false, onClick }: {
  title: string;
  /** Without it the tile shows only its title row. */
  description?: string;
  action: "chat" | "start" | "setup";
  /** The template is its server's default. */
  standard?: boolean;
  disabled: boolean;
  /** Its start is under way: the tile stays locked and shows a spinner with "Starting ..." in the action position. */
  starting?: boolean;
  /** Fills its grid cell instead of keeping the Start page's maximum width. */
  fill?: boolean;
  onClick: () => void;
}) {
  return <li className={fill ? "w-full min-w-0" : "w-full max-w-[320px] min-w-0 only:col-span-full @max-[640px]/templates:max-w-none"}>
    <button aria-busy={starting || undefined} aria-label={action === "chat" ? "New chat" : `${action === "setup" ? "Set up" : "Start"} ${title}`}
      className={tileClass} disabled={disabled || starting} data-tile={title} onClick={onClick} type="button">
      <span className="flex min-w-0 items-start gap-2">
        <span className="min-w-0 flex-1 type-item [overflow-wrap:anywhere]" data-slot="start-title">{title}</span>
        {standard && <span className="ml-auto flex-none rounded-sm border border-current px-1 type-caption opacity-70">Default</span>}
        <span className="flex flex-none items-center gap-1 type-meta font-semibold text-muted-foreground group-enabled/tile:group-hover/tile:text-primary group-focus-visible/tile:text-primary group-aria-busy/tile:text-primary"
          data-action={action} data-slot="start-action">
          {starting
            ? <><Spinner aria-hidden className="size-3.5" />Starting ...</>
            : action === "chat" ? <PlusIcon aria-hidden className="size-3.5" />
              : action === "setup" ? <SlidersHorizontalIcon aria-hidden className="size-3.5" />
                : <PlayIcon aria-hidden className="size-3.5" />}
        </span>
      </span>
      {description !== undefined && <span className="line-clamp-2 type-body text-muted-foreground @max-[640px]/templates:line-clamp-1" data-slot="start-description">{description}</span>}
    </button>
  </li>;
}

/** The templates this user may start, as Start shows them in the browser and in the VS Code panel. */
export const connectionEntriesOf = (registry: PluginRegistry, access: AccessContext): ConnectionEntry[] => registry.startEntries
  .filter((entry) => entry.listed !== false && canStartEntry(access, entry.id))
  .map((entry) => ({
    id: entry.id, title: entry.title, description: entry.description, kind: entry.action,
    category: entry.category ?? (access.can("runs.inspect") ? "Run scripts" : "Workflows"), guided: registry.guideFor(entry) !== undefined,
  }));

/** A server's templates as tiles on Start, the default template or New chat first, in the browser and in VS Code; a narrow container lists them as compact rows. */
export function StartTiles({ entries, defaultEntry, label, descriptions = true, disabled = false, starting, onNewChat, onStart }: {
  entries: readonly ConnectionEntry[];
  defaultEntry?: string;
  label: string;
  /** Without them every tile shows only its title row. */
  descriptions?: boolean;
  disabled?: boolean;
  /** The start under way in this list, New chat without entryId; it locks every tile. */
  starting?: { readonly entryId?: string };
  /** Without it the New chat tile is missing. */
  onNewChat?: () => void;
  onStart: (entryId: string) => void;
}) {
  const standard = entries.find((entry) => entry.id === defaultEntry);
  const others = entries.filter((entry) => entry.id !== defaultEntry);
  const locked = disabled || starting !== undefined;
  const shown = (description: string) => descriptions ? description : undefined;
  return <div className="@container/templates min-w-0">
    <ul aria-label={label} className="grid grid-cols-1 gap-2 @[240px]/templates:grid-cols-[repeat(auto-fill,minmax(240px,1fr))]">
      {standard
        ? <StartTile action={standard.guided ? "setup" : "start"} description={shown(standard.description)} disabled={locked} onClick={() => onStart(standard.id)} standard
          starting={starting?.entryId === standard.id} title={standard.title} />
        : onNewChat && <StartTile action="chat" description={shown(NEW_CHAT.description)} disabled={locked} onClick={onNewChat}
          starting={starting !== undefined && starting.entryId === undefined} title={NEW_CHAT.title} />}
      {others.map((entry) => <StartTile action={entry.guided ? "setup" : "start"} description={shown(entry.description)} disabled={locked} key={entry.id}
        onClick={() => onStart(entry.id)} starting={starting?.entryId === entry.id} title={entry.title} />)}
    </ul>
  </div>;
}
