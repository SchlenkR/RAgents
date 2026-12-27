import { statSync } from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { DomainError, type AccessContext, type JsonValue, type RunListDetail, type RunState, type StartOptionContribution, type StartOptionContext } from "@ragents/engine";
import { canonicalPath, containsWorkspacePath, ownHome, protectedDataRoots, type ShellTools } from "@ragents/workspace-executor";
import { shellPlatformChapter } from "./shell-platform.js";
import { storedStartOption } from "@ragents/host/ragents/start-option-state.js";
import type { WorkspaceResolver } from "@ragents/host/ragents/workspace-runtime.js";
import {
  freshServerBinding,
  FRESH_WORKSPACE_LABEL,
  isFreshFolder,
  isWorkspaceBinding,
  storedWorkspaceBinding,
  WORKSPACE_BINDING_OPTION_ID,
  WORKSPACE_FIXED_STATE_ID,
  workspaceBindingSummary,
  withCurrentLabel,
  type ExistingWorkspaceFolder,
  type FreshWorkspaceLabels,
  type FreshWorkstationFolder,
  type WorkspaceBinding,
  type WorkspaceBindingPresentation,
  type WorkspaceClientInfo,
  type RunFolderInfo,
  type WorkspaceSessionMetadata,
} from "../contract.js";
import type { WorkspaceClientRegistry } from "./clients.js";

export type WorkspaceRunState = Pick<RunState, "ownerUserId" | "pluginStates">;

const machineSchema = Type.Union([
  Type.Literal("server"),
  Type.Object({ client: Type.String({ minLength: 8, maxLength: 64 }), label: Type.String() }, { additionalProperties: false }),
]);

const folderSchema = Type.Union([
  Type.Literal("fresh"),
  Type.Object({ path: Type.String({ minLength: 1 }), fresh: Type.Optional(Type.Literal(true)) }, { additionalProperties: false }),
]);

const bindingSchema = Type.Object({ machine: machineSchema, folder: folderSchema }, { additionalProperties: false });

/** A run on a workstation with its ID, label, and the folder there; `fresh` then already carries its path. */
export type WorkstationBinding = {
  machine: { client: string; label: string };
  folder: ExistingWorkspaceFolder | FreshWorkstationFolder;
};

const insideFolder = (folder: string, candidate: string): boolean => {
  const separator = folder.includes("\\") ? "\\" : "/";
  const root = folder.endsWith(separator) ? folder.slice(0, -separator.length) : folder;
  return candidate === root || candidate.startsWith(root + separator);
};

/** The folder of a run below the folder in which a workstation creates the new folders per run; with its separator. */
export const workstationRunFolder = (runsDirectory: string, runId: string): string => {
  const separator = runsDirectory.includes("\\") ? "\\" : "/";
  const root = runsDirectory.endsWith(separator) ? runsDirectory.slice(0, -separator.length) : runsDirectory;
  return `${root}${separator}${runId}`;
};

/** The binding of a run; without a stored choice the new folder on the server, an unreadable one blocks the run with a cause. */
export const bindingOf = (state: WorkspaceRunState | null): WorkspaceBinding => {
  const stored = storedStartOption(state, WORKSPACE_BINDING_OPTION_ID);
  if (stored === undefined) return freshServerBinding();
  const binding = storedWorkspaceBinding(stored);
  if (!binding || (binding.machine !== "server" && binding.folder === "fresh")) {
    throw new Error(`The stored workspace binding is invalid: ${JSON.stringify(stored)}`);
  }
  return binding;
};

export const isWorkstationBinding = (binding: WorkspaceBinding): binding is WorkstationBinding =>
  binding.machine !== "server" && binding.folder !== "fresh";

/** A run uses only workstations of its owner, a run without an owner only those signed in without a user. */
export const workspaceOwnerOf = (state: WorkspaceRunState | null): string | null => state?.ownerUserId ?? null;

/** The existing folder on the server machine that the run is bound to; a new folder and a workstation are not there. */
export const boundServerDirectory = (state: WorkspaceRunState | null): string | null => {
  const { machine, folder } = bindingOf(state);
  return machine === "server" && folder !== "fresh" ? folder.path : null;
};

/** An existing folder of this server; the same check as when choosing the start option. */
export const serverDirectoryFolder = (directory: string): ExistingWorkspaceFolder => {
  if (!path.isAbsolute(directory)) throw new DomainError("workspace-path-relative", "The folder must be an absolute path.", 400);
  const resolved = path.resolve(directory);
  if (!statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) {
    throw new DomainError("workspace-path-missing", `The folder ${resolved} does not exist on the server.`, 400);
  }
  return { path: resolved };
};

/** The bash of a run runs on the executor of its binding; the prompt therefore names its platform and tools, not those of the server. */
export const executorShellChapter = (
  registry: WorkspaceClientRegistry,
  owner: string | null,
  binding: WorkspaceBinding,
  serverTools: ShellTools,
): string => {
  const { machine } = binding;
  if (machine === "server") return shellPlatformChapter(process.platform, serverTools);
  const client = registry.info(owner, machine.client);
  return client
    ? shellPlatformChapter(client.platform as NodeJS.Platform, { ripgrep: client.ripgrep })
    : `## Shell platform\n\nThe workstation ${machine.label} that holds this project is not registered right now, `
      + "so the platform of its shell is unknown; the workspace tools fail until it connects again.";
};

/** Where the root of a run is, in words: on a workstation with its label, otherwise the path itself. */
export const workspaceLocation = (binding: WorkspaceBinding, location: string): string =>
  binding.machine === "server" ? location : `Workstation ${binding.machine.label}: ${location}`;

/** The contribution provides the new folder per run as soon as there is one; on a workstation only if it explicitly can there. */
export const freshLabels = (contribution: WorkspaceResolver | undefined): FreshWorkspaceLabels => ({
  server: contribution?.kind?.label ?? FRESH_WORKSPACE_LABEL,
  client: contribution ? contribution.workstation?.label ?? null : FRESH_WORKSPACE_LABEL,
});

/** The run's binding with the current label of its workstation. */
export const currentBindingOf = (registry: WorkspaceClientRegistry, state: WorkspaceRunState | null): WorkspaceBinding => {
  const binding = bindingOf(state);
  return binding.machine === "server" ? binding : withCurrentLabel(binding, registry.info(workspaceOwnerOf(state), binding.machine.client)?.label);
};

/** A run in its new folder on the server, unless its template fixes the workspace. */
export const isContinuable = (state: WorkspaceRunState | null): boolean => {
  const { machine, folder } = bindingOf(state);
  return state !== null && machine === "server" && folder === "fresh" && storedStartOption(state, WORKSPACE_FIXED_STATE_ID) === undefined;
};

export const sessionMetadataOf = (binding: WorkspaceBinding, contribution: WorkspaceResolver | undefined, folders: readonly RunFolderInfo[], continuable: boolean): WorkspaceSessionMetadata =>
  ({ binding, summary: workspaceBindingSummary(binding, freshLabels(contribution)), folders, continuable });

/** The run list names the workspace unless the run works in the new folder on the server. */
export const workspaceListDetail = ({ binding, summary }: WorkspaceSessionMetadata): RunListDetail | undefined =>
  binding.machine === "server" && binding.folder === "fresh" ? undefined : { label: "Workspace", text: summary, icon: "folder" };

const unsupported = (message: string): DomainError => new DomainError("workspace-binding-unsupported", message, 400);

/** The own home of an application may lie in its project; as part of a workspace, a run could read tokens and journals there. */
const assertOutsideDataRoots = ({ path: directory }: ExistingWorkspaceFolder): void => {
  if (ownHome() === undefined) return;
  const folder = canonicalPath(directory);
  const root = protectedDataRoots().find((entry) => containsWorkspacePath(canonicalPath(entry), folder) || containsWorkspacePath(folder, canonicalPath(entry)));
  if (root) throw new DomainError("workspace-path-protected", `The folder ${directory} overlaps the RAgents data folder ${root}. Choose a folder beside it.`, 403);
};

export const permittedServerDirectory = (directory: string, contribution: WorkspaceResolver | undefined): ExistingWorkspaceFolder => {
  if (!(contribution?.kind?.serverFolders ?? true)) {
    throw unsupported(`An existing folder on the server machine is not a binding here; choose ${freshLabels(contribution).server} or a workstation.`);
  }
  const folder = serverDirectoryFolder(directory);
  assertOutsideDataRoots(folder);
  return folder;
};

/** A workstation of the acting user that offers the folder; a new folder per run gets its path there below its folder for runs. */
const workstationBinding = (
  client: WorkspaceClientInfo,
  folder: WorkspaceBinding["folder"],
  runId: string,
  labels: FreshWorkspaceLabels,
): WorkstationBinding => {
  const machine = { client: client.id, label: client.label };
  if (isFreshFolder(folder)) {
    if (labels.client === null) {
      throw unsupported(`A new folder per run exists here only on the server (${labels.server}); choose one there or an existing folder of the workstation.`);
    }
    return { machine, folder: { path: workstationRunFolder(client.runsDirectory, runId), fresh: true } };
  }
  if (!client.folders.some((offered) => insideFolder(offered, folder.path))) {
    throw new DomainError("workspace-client-folder", `The workstation ${client.label} does not offer the folder ${folder.path}.`, 400);
  }
  return { machine, folder: { path: folder.path } };
};

export const workspaceBindingOption = (
  registry: WorkspaceClientRegistry,
  contribution: () => WorkspaceResolver | undefined,
  accessFor: (userId: string | null) => AccessContext,
  validateAccess?: (binding: WorkspaceBinding, context: StartOptionContext) => void,
): StartOptionContribution => ({
  id: WORKSPACE_BINDING_OPTION_ID,
  schema: bindingSchema,
  selectable: () => true,
  defaultValue: () => freshServerBinding(),
  accept: (value, context) => {
    const { runId, userId } = context;
    if (!isWorkspaceBinding(value)) throw new DomainError("workspace-binding-invalid", "The workspace binding has no valid format.", 400);
    validateAccess?.(value, context);
    const labels = freshLabels(contribution());
    const { machine, folder } = value;
    if (machine === "server") {
      if (folder === "fresh") return freshServerBinding();
      if ("fresh" in folder) throw new DomainError("workspace-binding-invalid", "On the server, the host creates the new folder per run; it has no chosen path.", 400);
      if (!accessFor(userId).can("*")) {
        throw new DomainError("workspace-server-folder-admin", "Only administrators may bind an existing folder on the server.", 403);
      }
      return { machine, folder: permittedServerDirectory(folder.path, contribution()) };
    }
    const client = registry.info(userId, machine.client);
    if (!client) throw new DomainError("workspace-client-disconnected", `The workstation ${machine.label || machine.client} is not connected.`, 409);
    return workstationBinding(client, folder, runId, labels);
  },
  describe: (_value, { userId }) => {
    const presentation: WorkspaceBindingPresentation = {
      kind: "workspace-binding",
      clients: registry.list(userId),
      fresh: freshLabels(contribution()),
      serverFolders: accessFor(userId).can("*") && (contribution()?.kind?.serverFolders ?? true),
    };
    return presentation as unknown as JsonValue;
  },
  ownerOnly: (value) => {
    const binding = storedWorkspaceBinding(value);
    return binding !== undefined && binding.machine !== "server";
  },
});
