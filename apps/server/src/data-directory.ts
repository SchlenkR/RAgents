import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { outsideSharedData, ownHome, ragentsDataRoot } from "@ragents/workspace-executor/src/tools.ts";

export { ragentsDataRoot };

/** An application owns its host with an own home or as an embedded host, and may keep the data in its own project. */
export const ownedByApplication = (environment: NodeJS.ProcessEnv = process.env): boolean =>
  ownHome(environment) !== undefined || environment.RAGENTS_HOST_KIND === "embedded";

export function defaultDataDirectory(profile: string, home = homedir()): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(profile)) throw new Error("PRODUCT_PROFILE must be a simple profile name.");
  return path.join(ragentsDataRoot(home), profile);
}

/** The data folder from DATA_DIR or the profile, otherwise the default. */
export const dataDirectoryFor = (profile: string, configured: string | undefined, environment: NodeJS.ProcessEnv = process.env): string =>
  outsideSharedData(path.resolve(configured ?? defaultDataDirectory(profile)), environment);

async function physicalDirectory(directory: string): Promise<string> {
  try {
    return await realpath(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const entry = await lstat(directory).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return undefined;
      throw cause;
    });
    if (entry) throw error;
    const parent = path.dirname(directory);
    if (parent === directory) throw error;
    return path.join(await physicalDirectory(parent), path.basename(directory));
  }
}

export async function assertDataDirectoryIsolated(directory: string): Promise<void> {
  const physical = await physicalDirectory(path.resolve(directory));
  for (let current = physical; ; current = path.dirname(current)) {
    for (const marker of [".git", "pnpm-workspace.yaml", "package.json"]) {
      const filename = path.join(current, marker);
      const entry = await lstat(filename).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (entry) throw new Error(`DATA_DIR is inside a project (${filename}). Choose an external data folder, for example ~/.local/share/ragents/<profile>.`);
    }
    if (path.dirname(current) === current) return;
  }
}
