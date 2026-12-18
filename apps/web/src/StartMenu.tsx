import { ChevronDownIcon, PlayIcon, PlusIcon, SlidersHorizontalIcon } from "lucide-react";
import { canStartEntry, type AccessContext } from "../../../packages/ragents/src/access";
import type { ConnectionEntry } from "./panel/contract";
import type { PluginRegistry } from "./PluginRegistry";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger, Spinner } from "./ui";

const NEW_CHAT = { title: "New chat", description: "Empty run; the task takes shape in the chat." };

type StartAction = "chat" | "start" | "setup";
const startLabel = (action: StartAction, title: string) => action === "chat" ? title : `${action === "setup" ? "Set up" : "Start"} ${title}`;
const startIcons = { chat: PlusIcon, start: PlayIcon, setup: SlidersHorizontalIcon };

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
  starting?: { readonly entryId?: string };
  onNewChat?: () => void;
  onStart: (entryId: string) => void;
}

function startChoices({ entries, defaultEntry, onNewChat, onStart }: StartProps) {
  const template = (entry: ConnectionEntry) => ({
    ...entry, action: entry.guided ? "setup" as const : "start" as const, onClick: () => onStart(entry.id),
  });
  const standard = entries.find((entry) => entry.id === defaultEntry) ?? (!onNewChat ? entries[0] : undefined);
  const primary = standard ? template(standard) : onNewChat && { ...NEW_CHAT, id: undefined, action: "chat" as const, onClick: onNewChat };
  return { primary, others: entries.filter((entry) => entry !== standard).map(template) };
}

export function StartMenu(props: StartProps) {
  const { primary, others } = startChoices(props);
  const busy = props.starting !== undefined;
  const disabled = props.disabled || busy;
  const Icon = primary && startIcons[primary.action];
  if (!primary && !others.length) return null;
  return <div className="flex min-w-0 max-w-[48%] shrink-0 items-center gap-0.5">
    {primary && Icon && <Button aria-busy={busy || undefined} aria-description={primary.description} aria-label={startLabel(primary.action, primary.title)}
      className="min-w-0 shrink" disabled={disabled} onClick={primary.onClick} size="sm">
      {busy ? <><Spinner />Starting ...</> : <><Icon aria-hidden /><span className="truncate">{primary.title}</span></>}
    </Button>}
    {others.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger aria-busy={!primary && busy || undefined} aria-label="Templates" disabled={disabled}
        render={<Button className="min-w-0" size={primary ? "icon-sm" : "sm"} />}>
        {!primary && (busy ? <><Spinner />Starting ...</> : "Templates")}<ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent heading="Templates" align="end" className="w-[min(24rem,var(--available-width))]">
        <DropdownMenuGroup className="entry-list">
          {others.map((entry) => {
            const ActionIcon = startIcons[entry.action];
            return <DropdownMenuItem aria-description={entry.description} aria-label={startLabel(entry.action, entry.title)}
              disabled={disabled} key={entry.id} onClick={entry.onClick}>
              <ActionIcon aria-hidden />
              <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                <span className="type-item">{entry.title}</span>
                <span className="type-meta text-muted-foreground">{entry.description}</span>
              </span>
            </DropdownMenuItem>;
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>;
}
