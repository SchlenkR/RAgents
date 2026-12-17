import { ChevronDownIcon, PlayIcon, PlusIcon, SlidersHorizontalIcon } from "lucide-react";
import { canStartEntry, type AccessContext } from "../../../packages/ragents/src/access";
import type { ConnectionEntry } from "./panel/contract";
import type { PluginRegistry } from "./PluginRegistry";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spinner, Tooltip, TooltipContent, TooltipTrigger } from "./ui";
import { focusRing } from "./ui/interaction";

const NEW_CHAT = { title: "New chat", description: "Empty run; the task takes shape in the chat." };

type StartAction = "chat" | "start" | "setup";
const startLabel = (action: StartAction, title: string) => action === "chat" ? title : `${action === "setup" ? "Set up" : "Start"} ${title}`;
const startIcons = { chat: PlusIcon, start: PlayIcon, setup: SlidersHorizontalIcon };

const tileClass = `group/tile flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-card @max-[640px]/templates:gap-0.5 @max-[640px]/templates:p-2 ${focusRing}`
  + " enabled:hover:border-border-strong enabled:hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_6%)] disabled:not-aria-busy:opacity-60"
  + " aria-busy:border-border-strong aria-busy:bg-[color-mix(in_srgb,var(--card),var(--foreground)_6%)]";

/** One Start page item: title, description and a top-right action; run scripts in a run use it too. */
export function StartTile({ title, description, action, standard, disabled, starting = false, fill = false, onClick }: {
  title: string;
  /** Without it the tile shows only its title row. */
  description?: string;
  action: StartAction;
  /** The template is its server's default. */
  standard?: boolean;
  disabled: boolean;
  /** Its start is under way: the tile stays locked and shows a spinner with "Starting ..." in the action position. */
  starting?: boolean;
  /** Fills its grid cell instead of keeping the Start page's maximum width. */
  fill?: boolean;
  onClick: () => void;
}) {
  const Icon = startIcons[action];
  return <li className={fill ? "w-full min-w-0" : "w-full max-w-[320px] min-w-0 only:col-span-full @max-[640px]/templates:max-w-none"}>
    <button aria-busy={starting || undefined} aria-label={startLabel(action, title)}
      className={tileClass} disabled={disabled || starting} data-tile={title} onClick={onClick} type="button">
      <span className="flex min-w-0 items-start gap-2">
        <span className="min-w-0 flex-1 type-item [overflow-wrap:anywhere]" data-slot="start-title">{title}</span>
        {standard && <span className="ml-auto flex-none rounded-sm border border-current px-1 type-caption opacity-70">Default</span>}
        <span className="flex flex-none items-center gap-1 type-meta font-semibold text-muted-foreground group-enabled/tile:group-hover/tile:text-primary group-focus-visible/tile:text-primary group-aria-busy/tile:text-primary"
          data-action={action} data-slot="start-action">
          {starting
            ? <><Spinner aria-hidden className="size-3.5" />Starting ...</>
            : <Icon aria-hidden className="size-3.5" />}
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

interface StartProps {
  entries: readonly ConnectionEntry[];
  defaultEntry?: string;
  disabled?: boolean;
  /** The start under way in this list, New chat without entryId; it locks every tile. */
  starting?: { readonly entryId?: string };
  /** Without it the New chat tile is missing. */
  onNewChat?: () => void;
  onStart: (entryId: string) => void;
}

function startChoices({ entries, defaultEntry, onNewChat, onStart }: StartProps, firstAsDefault = false) {
  const template = (entry: ConnectionEntry) => ({
    ...entry, action: entry.guided ? "setup" as const : "start" as const, onClick: () => onStart(entry.id),
  });
  const standard = entries.find((entry) => entry.id === defaultEntry) ?? (firstAsDefault && !onNewChat ? entries[0] : undefined);
  const primary = standard ? template(standard) : onNewChat && { ...NEW_CHAT, id: undefined, action: "chat" as const, onClick: onNewChat };
  return { primary, others: entries.filter((entry) => entry !== standard).map(template) };
}

export function StartTiles(props: StartProps & { label: string; descriptions?: boolean }) {
  const { primary, others } = startChoices(props);
  const { label, disabled, starting, descriptions = true } = props;
  return <div className="@container/templates min-w-0">
    <ul aria-label={label} className="grid grid-cols-1 gap-2 @[240px]/templates:grid-cols-[repeat(auto-fill,minmax(240px,1fr))]">
      {(primary ? [primary, ...others] : others).map((entry) => <StartTile action={entry.action} description={descriptions ? entry.description : undefined}
        disabled={disabled || starting !== undefined} key={entry.id === undefined ? "chat" : `entry:${entry.id}`} onClick={entry.onClick} standard={entry === primary && entry.id !== undefined}
        starting={starting !== undefined && starting.entryId === entry.id} title={entry.title} />)}
    </ul>
  </div>;
}

export function StartMenu(props: StartProps) {
  const { primary, others } = startChoices(props, true);
  const busy = props.starting !== undefined;
  const disabled = props.disabled || busy;
  const Icon = primary && startIcons[primary.action];
  if (!primary && !others.length) return null;
  // A truncated default still needs its full template title and description.
  return <div className="flex min-w-0 max-w-[48%] shrink-0 items-center gap-0.5">
    {primary && Icon && <Tooltip>
      <TooltipTrigger aria-busy={busy || undefined} aria-description={primary.description} aria-label={startLabel(primary.action, primary.title)}
        disabled={disabled} onClick={primary.onClick} render={<Button disabled={disabled} className="min-w-0 shrink" size="sm" />}>
        {busy ? <><Spinner />Starting ...</> : <><Icon aria-hidden /><span className="truncate">{primary.title}</span></>}
      </TooltipTrigger>
      <TooltipContent className="pointer-events-none block [overflow-wrap:anywhere]">{startLabel(primary.action, primary.title)} - {primary.description}</TooltipContent>
    </Tooltip>}
    {others.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger aria-busy={!primary && busy || undefined} aria-label="Templates" disabled={disabled}
        render={<Button className="min-w-0" size={primary ? "icon-sm" : "sm"} />}>
        {!primary && (busy ? <><Spinner />Starting ...</> : "Templates")}<ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(24rem,var(--available-width))]">
        {others.map((entry) => {
          const ActionIcon = startIcons[entry.action];
          return <DropdownMenuItem aria-description={entry.description} aria-label={startLabel(entry.action, entry.title)}
            disabled={disabled} key={entry.id} onClick={entry.onClick}>
            <ActionIcon aria-hidden />
            <span className="grid min-w-0 [overflow-wrap:anywhere]">
              <span className="type-item">{entry.title}</span>
              <span className="type-meta text-muted-foreground">{entry.description}</span>
            </span>
          </DropdownMenuItem>;
        })}
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>;
}
