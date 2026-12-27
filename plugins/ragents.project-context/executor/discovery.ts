import path from "node:path";
import type { FileAccess, Settings } from "../contract.js";
import { ancestors, display, expand, inside, markdown, personalDirectory, type Entry, type Files } from "./files.js";
import { frontmatter, matches, rulePaths } from "./markdown.js";

export type Source = {
  file: string;
  entry: Entry;
  role: string;
  trusted: boolean;
  body?: string;
};

export async function locations(files: Files, folder: string, settings: Settings) {
  const root = await files.lookup(folder);
  if (!root?.directory) throw new Error("The bound project folder is missing.");
  const user = personalDirectory(files, settings);
  const roots = [root.real];
  for (const candidate of [...user ? [user] : [], ...settings.importRoots.map((dir) => expand(files.home, dir))]) {
    const entry = await files.lookup(candidate);
    if (entry?.directory) roots.push(entry.real);
  }
  return {
    root: root.real, user,
    allowed: (real: string) => roots.some((dir) => inside(dir, real)),
    show: (file: string) => display(root.real, files.home, file),
  };
}
export type Locations = Awaited<ReturnType<typeof locations>>;

export async function touched(files: Files, folder: string, root: string, accesses: readonly FileAccess[]) {
  const paths = new Set<string>();
  for (const access of accesses) {
    if (access.path.startsWith("@") || access.cwd?.startsWith("@")) continue;
    const candidate = access.path.startsWith("~/") ? expand(files.home, access.path)
      : path.resolve(folder, access.cwd ?? ".", access.path);
    const file = inside(folder, candidate) ? path.join(root, path.relative(folder, candidate)) : candidate;
    if (!inside(root, file)) continue;
    const entry = await files.lookup(file);
    if (entry && !entry.directory && inside(root, entry.real)) paths.add(file);
  }
  return [...paths];
}

export async function discover(files: Files, settings: Settings, location: Locations, targets: readonly string[] | undefined,
  blocked: (file: string) => void, seen: (real: string) => boolean): Promise<Source[]> {
  const { root, user, allowed } = location;
  const startup = ancestors(root);
  const nested = new Set(targets?.flatMap((file) => ancestors(path.dirname(file)).filter((dir) => dir !== root && inside(root, dir))));
  const directories = [...startup, ...nested];
  const sources: Source[] = [];
  // The ancestors of the project are real paths, so a linked home folder is compared by its real path too.
  const defaultUser = path.join((await files.lookup(files.home))?.real ?? files.home, ".claude");
  const userRoot = user || defaultUser;
  const userFile = path.join(userRoot, settings.instructionFiles[0]);
  const userRules = path.join(userRoot, "rules");
  const isolated = files.own !== files.home;

  const permitted = (file: string, real: string) => {
    if (file === real || allowed(real)) return true;
    blocked(file);
    return false;
  };
  const select = async (dir: string, names: readonly string[]) => {
    const found: Source[] = [];
    for (const name of names) {
      const file = path.join(dir, name);
      if (file === userFile || file === path.join(defaultUser, settings.instructionFiles[0]) || isolated && inside(defaultUser, file)) continue;
      const entry = await files.lookup(file);
      if (entry && !entry.directory) found.push({ file, entry, role: "project instructions", trusted: false });
    }
    return found;
  };
  async function rules(dir: string, base: string, trusted: boolean, unconditional: boolean) {
    if (!settings.rules || (!trusted && (dir === userRules || dir === path.join(defaultUser, "rules")))) return;
    for (const { file, entry } of await markdown(files, dir, trusted ? () => true : permitted)) {
      if (seen(entry.real)) continue;
      const { data, body } = frontmatter(await files.read(entry.real));
      const patterns = rulePaths(data.paths);
      const applies = patterns.length ? targets?.some((target) => inside(base, target)
        && matches(patterns, path.relative(base, target).split(path.sep).join("/"))) : unconditional;
      if (applies) sources.push({ file, entry, role: "rule", trusted, body });
    }
  }

  if (user) {
    if (!targets && settings.instructions) {
      const entry = await files.lookup(userFile);
      if (entry && !entry.directory) sources.push({ file: userFile, entry, role: "user instructions", trusted: true });
    }
    await rules(userRules, root, true, !targets);
  }
  const projects = new Map<string, Source[]>();
  if (settings.instructions) {
    for (const dir of directories) projects.set(dir, await select(dir, settings.instructionFiles));
  }
  const hasProject = startup.some((dir) => projects.get(dir)?.length);
  for (const dir of directories) {
    const load = !targets || nested.has(dir);
    if (load && settings.instructions) {
      const primary = projects.get(dir)!;
      const agents = settings.mode === "claude-md-and-agents-md"
        || settings.mode === "claude-md-or-agents-md" && !hasProject && !primary.length;
      const secondary = agents ? await select(dir, settings.agentsFiles) : [];
      for (const source of [...primary, ...secondary]) {
        if (permitted(source.file, source.entry.real)) sources.push(source);
      }
    }
    await rules(path.join(dir, ".claude", "rules"), dir, false, load);
  }
  return sources;
}
