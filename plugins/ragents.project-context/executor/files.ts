import { constants } from "node:fs";
import { mkdir, open, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Settings } from "../contract.js";

export type Entry = Readonly<{ real: string; directory: boolean; modified: number }>;
export type Files = Readonly<{
  home: string;
  /** The home that belongs to this RAgents: the user's, or the one an application gave it. */
  own: string;
  lookup: (file: string) => Promise<Entry | undefined>;
  names: (folder: string) => Promise<string[]>;
  read: (file: string) => Promise<string>;
  mkdir: (folder: string) => Promise<void>;
  create: (file: string, text: string) => Promise<void>;
}>;

export const disk = (own = homedir()): Files => ({
  home: homedir(),
  own,
  async lookup(file) {
    try {
      const real = await realpath(file);
      const info = await stat(real);
      if (info.isFile() || info.isDirectory()) return { real, directory: info.isDirectory(), modified: info.mtimeMs };
    } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  },
  names: async (folder) => (await readdir(folder)).sort(),
  async read(file) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await handle.stat()).isFile() || await realpath(file) !== file)
        throw new Error("The resolved file changed while opening it.");
      return await handle.readFile("utf8");
    } finally { await handle.close(); }
  },
  mkdir: async (folder) => { await mkdir(folder, { recursive: true, mode: 0o700 }); },
  create: (file, text) => writeFile(file, text, { flag: "wx", mode: 0o600 }),
});

export const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
};

export const expand = (home: string, file: string) => {
  if (file === "~" || file.startsWith("~/")) return path.resolve(home, file.slice(2));
  if (!path.isAbsolute(file)) throw new Error(`Expected an absolute path on this machine: ${file}`);
  return path.normalize(file);
};

/** The folder with personal instructions and memory, or null when it is switched off. */
export const personalDirectory = (files: Files, { userDirectory }: Pick<Settings, "userDirectory">): string | null =>
  userDirectory === undefined ? path.join(files.own, ".claude") : userDirectory && expand(files.home, userDirectory);

export const display = (root: string, home: string, file: string) =>
  (inside(root, file) ? path.relative(root, file) : inside(home, file) ? "~/" + path.relative(home, file) : file)
    .split(path.sep).join("/").replace(/[\r\n]/g, " ");

export function ancestors(folder: string): string[] {
  const folders: string[] = [];
  for (let dir = folder; dir !== path.dirname(dir); dir = path.dirname(dir)) folders.unshift(dir);
  return folders;
}

export async function markdown(files: Files, folder: string, allowed: (file: string, real: string) => boolean) {
  const found: { file: string; entry: Entry }[] = [];
  const visited = new Set<string>();
  async function visit(file: string) {
    const entry = await files.lookup(file);
    if (!entry || !allowed(file, entry.real)) return;
    if (!entry.directory) {
      if (file.endsWith(".md")) found.push({ file, entry });
      return;
    }
    if (visited.has(entry.real)) return;
    visited.add(entry.real);
    for (const name of await files.names(entry.real)) await visit(path.join(file, name));
  }
  await visit(folder);
  return found;
}
