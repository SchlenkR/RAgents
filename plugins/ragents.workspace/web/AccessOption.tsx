import { DetailRow, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ragents/web/ui";
import { ComposerNotice } from "@ragents/web/chat/ComposerNotice";
import type { StartOptionBadgeContext, StartOptionControlContext } from "@ragents/web/PluginRegistry";
import { isWorkspaceAccessLevel, storedAccessLevel, type WorkspaceAccessLevel } from "../contract";

interface AccessPresentation {
  readonly machine: "server" | "workstation";
  readonly commandIsolation: "isolated" | "unsupported" | "unknown";
  /** Whether the server has a model that checks the calls of a run with auto access. */
  readonly autoAvailable: boolean;
  readonly unrestrictedDisabledReason: string | null;
}

const LABELS: Readonly<Record<WorkspaceAccessLevel, string>> = { strict: "Strict", auto: "Auto", full: "Full access" };

export const accessPresentationFrom = (value: unknown): AccessPresentation => {
  const raw = value as Record<string, unknown> | null;
  if (typeof raw !== "object" || raw === null || raw.kind !== "workspace-access"
    || (raw.machine !== "server" && raw.machine !== "workstation")
    || (raw.commandIsolation !== "isolated" && raw.commandIsolation !== "unsupported" && raw.commandIsolation !== "unknown")
    || typeof raw.autoAvailable !== "boolean"
    || (raw.unrestrictedDisabledReason !== null && typeof raw.unrestrictedDisabledReason !== "string")) {
    throw new Error("The workspace access option does not provide an access presentation.");
  }
  return {
    machine: raw.machine,
    commandIsolation: raw.commandIsolation,
    autoAvailable: raw.autoAvailable,
    unrestrictedDisabledReason: raw.unrestrictedDisabledReason,
  };
};

const accessFrom = (value: unknown): WorkspaceAccessLevel => {
  const level = storedAccessLevel(value);
  if (!level) throw new Error("The workspace access level must be strict, auto or full.");
  return level;
};

const parse = (option: StartOptionControlContext["option"]) => {
  try {
    return { level: accessFrom(option.value), presentation: accessPresentationFrom(option.presentation) };
  } catch (cause) {
    return { message: cause instanceof Error ? cause.message : String(cause) };
  }
};

function Shield() {
  return <svg aria-hidden fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24" width="14">
    <path d="M12 3 4.5 6v5.5c0 4 3 7.3 7.5 9.5 4.5-2.2 7.5-5.5 7.5-9.5V6z" />
    <path d="m8.5 12 2.5 2.5 4.5-5" />
  </svg>;
}

export function AccessControl({ option, disabled, error, setValue }: StartOptionControlContext) {
  const parsed = parse(option);
  if ("message" in parsed) return <ComposerNotice error message="Run access is unavailable." />;
  const { level, presentation } = parsed;
  const unrestricted = presentation.unrestrictedDisabledReason === null;
  if (level === "strict" && (!unrestricted || !option.selectable || option.locked)) return null;
  const isolation = level === "strict" && presentation.machine === "workstation" && presentation.commandIsolation !== "isolated"
    ? presentation.commandIsolation === "unsupported" ? "Commands are not isolated on this machine." : "Command isolation is unknown until the workstation reconnects." : undefined;
  const levels: readonly WorkspaceAccessLevel[] = presentation.autoAvailable || level === "auto" ? ["strict", "auto", "full"] : ["strict", "full"];
  const items = levels.map((value) => ({
    value,
    label: LABELS[value],
    disabled: value !== "strict" && !unrestricted || value === "auto" && !presentation.autoAvailable,
  }));
  return <div className="flex flex-none items-center gap-1" data-access-level={level}>
    <Select disabled={disabled} items={items} value={level}
      onValueChange={(next) => { if (isWorkspaceAccessLevel(next) && items.some((item) => item.value === next && !item.disabled)) void setValue(next); }}>
      <SelectTrigger aria-label="Run access" aria-description={LABELS[level]} data-composer-picker="access" size="sm"
        className={`min-w-0 max-w-full border-transparent bg-transparent px-2 font-medium dark:bg-transparent ${level === "full" ? "text-warning hover:text-warning open:text-warning" : "text-muted-foreground"}`}>
        <Shield /><SelectValue />
      </SelectTrigger>
      <SelectContent align="end" side="top">
        {items.map((item) => <SelectItem disabled={item.disabled} key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
    {isolation && <ComposerNotice message={isolation} />}
    {error && <ComposerNotice error message={error} />}
  </div>;
}

export const accessExplanation = (
  level: WorkspaceAccessLevel,
  machine: AccessPresentation["machine"],
  commandIsolation: AccessPresentation["commandIsolation"] = machine === "server" ? "isolated" : "unknown",
): string => {
  if (level === "auto") return "File tools accept every path and commands run without a sandbox, but a check reads each command, MCP call and file access outside the working folder first. "
    + "It stops what your messages did not ask for and can miss something."
    + (machine === "workstation" ? " Commands inherit the workstation environment, including secrets. Local confirmation is required." : "");
  if (level === "full") return machine === "server"
    ? "File tools accept every path and commands run without the process sandbox. The server environment keeps its safe allowlist."
    : "File tools accept every path and commands inherit the workstation environment, including secrets. Local confirmation is required.";
  const files = "Reads follow the machine's blocked and allowed areas; writes stay in the run's writable folders and write grants.";
  if (machine === "server") return `${files} Commands use the process sandbox and the server environment keeps its safe allowlist.`;
  const commands = commandIsolation === "isolated" ? "Commands are isolated by the workstation OS sandbox."
    : commandIsolation === "unsupported" ? "Commands are not isolated on this machine; the file rule applies to file tools only."
      : "Command isolation is unknown until the workstation reconnects.";
  return `${files} Secrets are removed from the environment. ${commands} Network access is unrestricted.`;
};

export function AccessBadge({ option }: StartOptionBadgeContext) {
  const parsed = parse(option);
  if ("message" in parsed) return <DetailRow label="Access"><span className="text-destructive" role="alert">{parsed.message}</span></DetailRow>;
  const { level, presentation } = parsed;
  return <DetailRow explanation={accessExplanation(level, presentation.machine, presentation.commandIsolation)} label="Access">
    <span className={level === "full" ? "text-warning" : undefined} data-access-level={level}>{LABELS[level]}</span>
  </DetailRow>;
}
