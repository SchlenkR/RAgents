import { readdir } from "node:fs/promises";
import { DomainError, implement, type JsonValue, type StartOptionContribution } from "@ragents/engine";
import type { RunManagement } from "@ragents/host/ragents/global-chat.js";
import {
  WORKSPACE_ACCESS_OPTION_ID,
  WORKSPACE_ALLOWED_CALLS_STATE_ID,
  WORKSPACE_BINDING_OPTION_ID,
  WORKSPACE_GRANTS_STATE_ID,
  workspaceContracts,
} from "../contract.js";
import { isContinuable, workspaceOwnerOf, type WorkspaceRunState, type WorkstationBinding } from "./binding.js";
import { ownerOf } from "./clients.js";

export interface ContinueRunOptions {
  runState: (runId: string) => WorkspaceRunState | null;
  bindingOption: StartOptionContribution;
  accessOption: StartOptionContribution;
  serverFolderFor: (runId: string) => string;
  copy: RunManagement["copy"];
}

const hasFiles = (directory: string): Promise<boolean> => readdir(directory).then((entries) => entries.length > 0, (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return false;
  throw error;
});

export const continuedRunNote = ({ machine, folder }: WorkstationBinding, filesOnServer: boolean): string => [
  `This conversation was copied from a run on the server. It now works in the folder ${folder.path} on the workstation ${machine.label}; files and commands act there.`,
  "Earlier statements about what is not possible, earlier paths on the server and earlier findings about file contents may no longer hold. Check the files in the folder before relying on them.",
  "Commands, services and access permissions of the original run do not apply here.",
  ...filesOnServer ? ["The files in the original run's folder on the server were not copied; they are still in the original run."] : [],
].join(" ");

/** The target goes through the start options of a new run, so its workstation, folder and access follow the same rules. */
export const continueRunMethod = ({ runState, bindingOption, accessOption, serverFolderFor, copy }: ContinueRunOptions) =>
  implement(workspaceContracts.continueRun, async ({ runId, commandId, client, path }, { access }) => {
    const state = runState(runId);
    if (!state) throw new DomainError("run-not-found", `The run ${runId} does not exist.`, 404);
    const userId = ownerOf(access);
    if (workspaceOwnerOf(state) !== userId) throw new DomainError("workspace-continue-owner", "Only the run's owner may continue it on a workstation.", 403);
    if (!isContinuable(state)) {
      throw new DomainError("workspace-continue-binding", "Only a run in its own folder on the server continues on a workstation, and only if its template does not fix the workspace.", 409);
    }
    const target = (values: Readonly<Record<string, JsonValue>>) => ({ runId, userId, values });
    const requested: JsonValue = { machine: { client, label: client }, folder: { path } };
    const level = accessOption.defaultValue(target({ [WORKSPACE_BINDING_OPTION_ID]: requested }));
    const binding = bindingOption.accept(requested, target({ [WORKSPACE_BINDING_OPTION_ID]: requested, [WORKSPACE_ACCESS_OPTION_ID]: level }));
    return {
      runId: await copy(runId, {
        commandId,
        note: continuedRunNote(binding as unknown as WorkstationBinding, await hasFiles(serverFolderFor(runId))),
        pluginStates: [
          { pluginId: WORKSPACE_BINDING_OPTION_ID, state: binding },
          { pluginId: WORKSPACE_ACCESS_OPTION_ID, state: level },
          { pluginId: WORKSPACE_GRANTS_STATE_ID, state: [] },
          { pluginId: WORKSPACE_ALLOWED_CALLS_STATE_ID, state: [] },
        ],
      }),
    };
  });
