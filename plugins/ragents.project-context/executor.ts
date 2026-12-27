import type { WorkspaceExecutorContribution } from "@ragents/workspace-executor";
import { operation, type Command } from "./contract.js";
import { disk, type Files } from "./executor/files.js";
import { load } from "./executor/load.js";
import { queryNotes, readNotes, storeNote } from "./executor/memory.js";
import { memoryFolder } from "./executor/project.js";

export async function execute(files: Files, folder: string, runId: string, { settings, request }: Command) {
  if (request.kind === "start" || request.kind === "access") return load(files, folder, settings, request);
  const write = request.kind === "store";
  if (!(write ? settings.memoryWrite : settings.memoryRead)) throw new Error("This memory operation is disabled.");
  const root = await files.lookup(folder);
  if (!root?.directory) throw new Error("The bound project folder is missing.");
  const directory = await memoryFolder(files, root.real, settings, write);
  if (write) return storeNote(files, directory, settings.inbox, runId, request);
  return queryNotes((await readNotes(files, directory, settings.inbox)).notes, request);
}

export const executor: WorkspaceExecutorContribution = (machine) => ({
  modules: [(host) => ({
    operations: {
      [operation]: async ({ runId, input }) => {
        const { root } = await host.contextFor(runId);
        try { return await execute(disk(machine.ragentsHome), root, runId, input as Command); }
        catch (error) {
          const { code, syscall } = error as NodeJS.ErrnoException;
          if (!code || !syscall) throw error;
          throw new Error(`Project context file operation ${syscall} failed (${code}). Check paths and permissions on the folder's machine.`);
        }
      },
    },
  })],
});
