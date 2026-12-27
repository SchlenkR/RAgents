import path from "node:path";
import type { Settings } from "../contract.js";
import { ancestors, expand, personalDirectory, type Files } from "./files.js";

export const projectSlug = (folder: string) => folder.replace(/[^A-Za-z0-9]/gu, "-");

export async function projects(files: Files, root: string): Promise<string[]> {
  for (const dir of ancestors(root).reverse()) {
    const git = await files.lookup(path.join(dir, ".git"));
    if (!git) continue;
    const candidates = new Set<string>();
    if (!git.directory) {
      const match = /^gitdir:\s*(.+)$/im.exec(await files.read(git.real));
      if (!match) throw new Error("Invalid gitdir in the project .git file.");
      const gitdir = path.resolve(dir, match[1].trim());
      const common = await files.lookup(path.join(gitdir, "commondir"));
      if (common && !common.directory) {
        const shared = path.resolve(gitdir, (await files.read(common.real)).trim());
        if (path.basename(shared) === ".git") candidates.add(path.dirname(shared));
      }
    }
    return [...candidates.add(dir).add(root)];
  }
  return [root];
}

export async function memoryFolder(files: Files, root: string, settings: Settings, create: boolean) {
  if (settings.memoryDirectory) {
    const fixed = expand(files.home, settings.memoryDirectory);
    if (create) await files.mkdir(fixed);
    const entry = await files.lookup(fixed);
    if (entry && !entry.directory) throw new Error("The configured memory directory is a file.");
    return entry?.real ?? fixed;
  }
  const base = settings.memoryRoot ? expand(files.home, settings.memoryRoot)
    : path.join(personalDirectory(files, settings)!, "projects");
  const candidates = await projects(files, root);
  if (create) await files.mkdir(base);
  const baseEntry = await files.lookup(base);
  if (baseEntry && !baseEntry.directory) throw new Error("The memory root is a file.");
  const parent = baseEntry?.real ?? base;
  const folders = candidates.map((dir) => path.join(parent, projectSlug(dir), "memory"));
  for (const folder of folders) {
    const entry = await files.lookup(folder);
    if (!entry) continue;
    if (!entry.directory || entry.real !== folder) throw new Error("The project memory path must be a directory without redirected links.");
    return folder;
  }
  const first = folders[0];
  if (create) {
    for (const part of [path.dirname(first), first]) {
      await files.mkdir(part);
      if ((await files.lookup(part))?.real !== part) throw new Error("The project memory path is redirected.");
    }
  }
  return first;
}
