import { useId, useMemo, useState } from "react";
import { FolderIcon } from "lucide-react";
import { ChoiceSelect, DetailRow, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ragents/web/ui";
import type {
  SessionMetadataContext,
  StartOptionBadgeContext,
  StartOptionControlContext,
} from "@ragents/web/PluginRegistry";
import {
  FRESH_WORKSPACE_LABEL,
  isFreshFolder,
  isWorkspaceBinding,
  storedWorkspaceBinding,
  withCurrentLabel,
  workspaceBindingSummary,
  WORKSPACE_METADATA_ID,
  type FreshWorkspaceLabels,
  type WorkspaceBinding,
  type WorkspaceBindingPresentation,
  type WorkspaceClientInfo,
  type RunFolderInfo,
  type WorkspaceSessionMetadata,
} from "../contract";

export interface BindingChoice {
  value: string;
  label: string;
}

type FolderChoice = "fresh" | "existing";

const SERVER = "server";

const errorClass = "text-sm text-destructive";

const labelClass = "text-sm font-medium text-muted-foreground";

const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);

const isClientInfo = (value: unknown): value is WorkspaceClientInfo => {
  const raw = value as Record<string, unknown> | null;
  return typeof raw === "object" && raw !== null
    && typeof raw.id === "string" && typeof raw.label === "string"
    && typeof raw.hostname === "string" && typeof raw.platform === "string"
    && Array.isArray(raw.folders) && raw.folders.every((folder) => typeof folder === "string")
    && typeof raw.runsDirectory === "string" && typeof raw.ripgrep === "boolean";
};

const isFreshLabels = (value: unknown): value is FreshWorkspaceLabels => {
  const raw = value as Record<string, unknown> | null;
  return typeof raw === "object" && raw !== null && typeof raw.server === "string"
    && (raw.client === null || typeof raw.client === "string");
};

const presentationFrom = (presentation: unknown, optionId: string): WorkspaceBindingPresentation => {
  const raw = presentation as Record<string, unknown> | null;
  if (typeof raw !== "object" || raw === null || raw.kind !== "workspace-binding"
    || !Array.isArray(raw.clients) || !raw.clients.every(isClientInfo)
    || !isFreshLabels(raw.fresh) || typeof raw.serverFolders !== "boolean") {
    throw new Error(`The start option ${optionId} does not provide a workspace presentation`);
  }
  return { kind: "workspace-binding", clients: raw.clients, fresh: raw.fresh, serverFolders: raw.serverFolders };
};

/** Also a frozen value from an older journal; the same mapping as on the server. */
const bindingFrom = (value: unknown, optionId: string): WorkspaceBinding => {
  const binding = storedWorkspaceBinding(value);
  if (!binding) throw new Error(`The value of the start option ${optionId} is not a workspace binding`);
  return binding;
};

const machineOf = (binding: WorkspaceBinding): string => binding.machine === SERVER ? SERVER : binding.machine.client;

const folderOf = (binding: WorkspaceBinding): FolderChoice => isFreshFolder(binding.folder) ? "fresh" : "existing";

const pathOf = (binding: WorkspaceBinding): string => {
  const { folder } = binding;
  return isFreshFolder(folder) ? "" : folder.path;
};

/** A new folder on a workstation is the same choice, whether already frozen with a path or not. */
const sameBinding = (left: WorkspaceBinding, right: WorkspaceBinding): boolean =>
  machineOf(left) === machineOf(right) && folderOf(left) === folderOf(right) && pathOf(left) === pathOf(right);

/** The server, the connected workstations only where the host offers them, and an already chosen workstation so that the choice stays readable. */
export const workspaceMachineChoices = (
  presentation: WorkspaceBindingPresentation,
  binding: WorkspaceBinding,
  machines: StartOptionControlContext["machines"],
): BindingChoice[] => {
  const { machine } = binding;
  const clients = machines === "all" ? presentation.clients : [];
  const current = machine === SERVER || clients.some((client) => client.id === machine.client) ? []
    : [{ value: machine.client, label: presentation.clients.some((client) => client.id === machine.client)
      ? `Workstation ${machine.label}` : `Workstation ${machine.label} (not connected)` }];
  return [
    { value: SERVER, label: "Server" },
    ...clients.map((client) => ({ value: client.id, label: `Workstation ${client.label}` })),
    ...current,
  ];
};

/** On the server, the new folder always exists, an existing one only without a contribution that excludes it; on a workstation the other way around. */
export const workspaceFolderChoices = (presentation: WorkspaceBindingPresentation, machine: string): BindingChoice[] => {
  const existing = { value: "existing", label: "Existing folder" };
  if (machine === SERVER) {
    return [{ value: "fresh", label: presentation.fresh.server }, ...(presentation.serverFolders ? [existing] : [])];
  }
  return [...(presentation.fresh.client === null ? [] : [{ value: "fresh", label: presentation.fresh.client }]), existing];
};

export const workspaceMetadataFrom = (value: unknown): WorkspaceSessionMetadata | undefined => {
  const raw = value as Record<string, unknown> | null;
  if (typeof raw !== "object" || raw === null || typeof raw.summary !== "string" || !isWorkspaceBinding(raw.binding)
    || !Array.isArray(raw.folders)) {
    return undefined;
  }
  return { binding: raw.binding, summary: raw.summary, folders: raw.folders as RunFolderInfo[], continuable: raw.continuable === true };
};

const parse = (option: StartOptionControlContext["option"]) => {
  try {
    return {
      presentation: presentationFrom(option.presentation, option.id),
      binding: bindingFrom(option.value, option.id),
    };
  } catch (cause) {
    return { message: messageOf(cause) };
  }
};

export function WorkspaceBindingControl({ disabled, error, machines: offeredMachines, option, setValue }: StartOptionControlContext) {
  const [machineDraft, setMachine] = useState<string | undefined>(undefined);
  const [folderDraft, setFolder] = useState<FolderChoice | undefined>(undefined);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const pathId = useId();
  const parsed = useMemo(() => parse(option), [option]);
  if ("message" in parsed) return <p className={errorClass} role="alert">{parsed.message}</p>;
  const { presentation, binding } = parsed;

  const machine = machineDraft ?? machineOf(binding);
  const folder = folderDraft ?? folderOf(binding);
  const path = draft ?? pathOf(binding);
  const machines = workspaceMachineChoices(presentation, binding, offeredMachines);
  const folderChoices = workspaceFolderChoices(presentation, machine);
  const client = presentation.clients.find((entry) => entry.id === machine);
  const offered = folder === "existing" ? client?.folders.map((entry) => ({ value: entry, label: entry })) ?? [] : [];

  const bindingOf = (nextMachine: string, nextFolder: FolderChoice, nextPath: string): WorkspaceBinding | undefined => {
    const label = presentation.clients.find((entry) => entry.id === nextMachine)?.label
      ?? (binding.machine !== SERVER && binding.machine.client === nextMachine ? binding.machine.label : nextMachine);
    const where = nextMachine === SERVER ? SERVER : { client: nextMachine, label };
    if (nextFolder === "fresh") return { machine: where, folder: "fresh" };
    return nextPath === "" ? undefined : { machine: where, folder: { path: nextPath } };
  };

  const commit = (nextMachine: string, nextFolder: FolderChoice, nextPath: string) => {
    const next = bindingOf(nextMachine, nextFolder, nextPath);
    if (next && !sameBinding(next, binding)) void setValue(next);
  };

  const chooseMachine = (next: string) => {
    const available = workspaceFolderChoices(presentation, next).map((choice) => choice.value as FolderChoice);
    const nextFolder = available.includes(folder) ? folder : available[0]!;
    const nextPath = path === "" ? presentation.clients.find((entry) => entry.id === next)?.folders[0] ?? "" : path;
    setMachine(next);
    setFolder(nextFolder);
    setDraft(nextPath);
    commit(next, nextFolder, nextPath);
  };

  const chooseFolder = (next: FolderChoice) => {
    const nextPath = path === "" ? client?.folders[0] ?? "" : path;
    setFolder(next);
    setDraft(nextPath);
    commit(machine, next, nextPath);
  };

  const chooseOffered = (next: string) => {
    setDraft(next);
    commit(machine, folder, next);
  };

  return (
    <div className="flex w-full flex-col items-start gap-2">
      <span className="text-sm font-semibold text-muted-foreground">Workspace</span>
      <div className="flex w-full flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <span className={labelClass}>Machine</span>
          <ChoiceSelect label="Workspace machine" disabled={disabled} options={machines} onValueChange={chooseMachine} value={machine} size="sm" />
        </div>
        <div className="flex flex-col gap-1">
          <span className={labelClass}>Folder</span>
          <ChoiceSelect label="Workspace folder" disabled={disabled} options={folderChoices} onValueChange={(next) => chooseFolder(next as FolderChoice)} value={folder} size="sm" />
        </div>
        {folder === "existing" && (
          <div className="flex min-w-[15rem] flex-1 flex-col gap-1">
            <Label className={labelClass} htmlFor={pathId}>Absolute path</Label>
            <Input
              size="sm"
              disabled={disabled}
              id={pathId}
              onBlur={() => commit(machine, folder, path)}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") commit(machine, folder, path); }}
              placeholder="/Users/name/project"
              value={path}
            />
          </div>
        )}
        {offered.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className={labelClass}>Offered folder</span>
            <Select disabled={disabled} items={offered} onValueChange={(next) => { if (next !== null) chooseOffered(next); }} value={offered.some((entry) => entry.value === path) ? path : null}>
              <SelectTrigger aria-label="Offered folder" className="min-w-0 max-w-full" size="sm"><SelectValue placeholder="Apply" /></SelectTrigger>
              <SelectContent>{offered.map((entry) => <SelectItem key={entry.value} value={entry.value}>{entry.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
      </div>
      {error && <p className={errorClass} role="alert">{error}</p>}
    </div>
  );
}

const freshLabelsOf = (presentation: unknown): FreshWorkspaceLabels => {
  const raw = presentation as Record<string, unknown> | null;
  return typeof raw === "object" && raw !== null && isFreshLabels(raw.fresh) ? raw.fresh : { server: FRESH_WORKSPACE_LABEL, client: FRESH_WORKSPACE_LABEL };
};

const clientsOf = (presentation: unknown): readonly WorkspaceClientInfo[] => {
  const raw = presentation as Record<string, unknown> | null;
  return typeof raw === "object" && raw !== null && Array.isArray(raw.clients) ? raw.clients as WorkspaceClientInfo[] : [];
};

export function WorkspaceBindingBadge({ option }: StartOptionBadgeContext) {
  if (!option.locked) return null;
  let binding: WorkspaceBinding;
  try {
    binding = bindingFrom(option.value, option.id);
  } catch (cause) {
    return <DetailRow label="Workspace"><span className="text-destructive" role="alert">{messageOf(cause)}</span></DetailRow>;
  }
  const { machine } = binding;
  const current = machine === "server" ? binding
    : withCurrentLabel(binding, clientsOf(option.presentation).find((client) => client.id === machine.client)?.label);
  const summary = workspaceBindingSummary(current, freshLabelsOf(option.presentation));
  return (
    <DetailRow explanation={workspaceExplanation(current)} label="Workspace">{summary}</DetailRow>
  );
}

export function WorkspaceMetadata({ session }: SessionMetadataContext) {
  const metadata = workspaceMetadataFrom(session.metadata?.[WORKSPACE_METADATA_ID]);
  if (!metadata) return null;
  return <div aria-label="Workspace" aria-description={workspaceExplanation(metadata.binding)} className="flex min-w-0 items-center gap-2 py-1" role="group">
    <FolderIcon aria-hidden className="size-4 shrink-0" />
    <code className="min-w-0 [overflow-wrap:anywhere]">{metadata.summary}</code>
    {metadata.binding.machine === "server" && <span className="flex-none text-muted-foreground">Server</span>}
  </div>;
}

const workspaceExplanation = (binding: WorkspaceBinding): string => {
  const folder = isFreshFolder(binding.folder) ? "a separate folder for this run" : "this project folder";
  const machine = binding.machine === "server" ? "the server" : `workstation ${binding.machine.label}`;
  return `Files and commands use ${folder} on ${machine}.`;
};
