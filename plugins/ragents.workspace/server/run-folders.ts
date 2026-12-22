import { DomainError, implement, type AccessContext, type MethodContribution } from "@ragents/engine";
import { listDirectory, readTextFile } from "@ragents/workspace-executor";
import { PLUGIN_ID_PATTERN, workspaceContracts, type RunFolderInfo } from "../contract.js";
import { onServer } from "./browse-route.js";
import type { RunFolder, RunFolders } from "./contract.js";

export class RunFolderRegistry implements RunFolders {
  readonly #folders = new Map<string, RunFolder>();

  register(folder: RunFolder): void {
    if (!PLUGIN_ID_PATTERN.test(folder.id) || !folder.id.includes(".") || this.#folders.has(folder.id)) {
      throw new Error(`Run folder ${folder.id} is invalid or already registered`);
    }
    if (!folder.label.trim()) throw new Error(`Run folder ${folder.id} needs a label`);
    this.#folders.set(folder.id, folder);
  }

  foldersOf(runId: string): readonly RunFolderInfo[] {
    return [...this.#folders.values()].filter((folder) => folder.directoryFor(runId) !== undefined)
      .map(({ id, label, readRight }) => ({ id, label, readRight }));
  }

  open(access: AccessContext, runId: string, id: string): { directory: string; describe: () => Promise<string> } {
    const folder = this.#folders.get(id);
    const directory = folder?.directoryFor(runId);
    if (!folder || directory === undefined) throw new DomainError("workspace-folder-not-found", `The run has no folder ${id}.`, 404);
    if (!access.can(folder.readRight)) throw new DomainError("access-denied", `The right ${folder.readRight} is missing.`, 403);
    return { directory, describe: async () => folder.describe(runId) };
  }
}

export const runFolderMethods = (folders: RunFolderRegistry, ensureSession: (runId: string) => void): MethodContribution[] => [
  implement(workspaceContracts.folders.list, ({ runId, folder, path }, { access }) => {
    ensureSession(runId);
    const { directory, describe } = folders.open(access, runId, folder);
    return onServer(async () => ({ ...await listDirectory(directory, path), location: await describe() }));
  }),
  implement(workspaceContracts.folders.preview, ({ runId, folder, path }, { access }) => {
    ensureSession(runId);
    const { directory } = folders.open(access, runId, folder);
    return onServer(() => readTextFile(directory, path));
  }),
];
