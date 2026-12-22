import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const FILE_LIMIT = 50_000;
const UNTRACKED_SIZE_LIMIT = 5 * 1024 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const SUBMODULE_MODE = "160000";

export interface ChangedFile {
  readonly path: string;
  /** The Git blobs of both sides; a side is missing for an added or deleted file. */
  readonly before?: string;
  readonly after?: string;
  /** Missing for binary files. */
  readonly added?: number;
  readonly removed?: number;
}

export interface Changes {
  readonly session: readonly ChangedFile[];
  /** Only in a Git repository. */
  readonly uncommitted?: readonly ChangedFile[];
}

const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

const git = async (args: readonly string[], options: { cwd: string; env?: Record<string, string>; input?: string }): Promise<Buffer> => {
  const child = spawn("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: options.cwd, env: { ...environment, ...options.env, GIT_OPTIONAL_LOCKS: "0" }, stdio: "pipe", timeout: GIT_TIMEOUT_MS });
  const output: Buffer[] = [];
  const errors: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
  child.stdin.on("error", () => undefined);
  child.stdin.end(options.input ?? "");
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  child.once("error", (cause: NodeJS.ErrnoException) => reject(cause.code === "ENOENT" && existsSync(options.cwd)
    ? new Error("Git must be installed to show file changes.") : cause));
  child.once("close", (code, signal) => code === 0 ? resolve() : reject(new Error(signal
    ? `git ${args[0]} was stopped after ${GIT_TIMEOUT_MS / 1000} s.` : `git ${args[0]} failed: ${Buffer.concat(errors).toString().trim()}`)));
  await promise;
  return Buffer.concat(output);
};

const lines = (output: Buffer): string[] => output.toString().split("\0").filter(Boolean);

const parseDiff = (output: Buffer): ChangedFile[] => {
  const tokens = lines(output);
  const files = new Map<string, ChangedFile>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.startsWith(":")) {
      const [oldMode, newMode, before, after] = token.slice(1).split(" ");
      const file = tokens[index += 1]!;
      if (oldMode === SUBMODULE_MODE || newMode === SUBMODULE_MODE) continue;
      files.set(file, { path: file, ...Number(oldMode) ? { before } : {}, ...Number(newMode) ? { after } : {} });
      continue;
    }
    const [added, removed, file] = token.split("\t");
    const known = files.get(file!);
    if (known && added !== "-") files.set(file!, { ...known, added: Number(added), removed: Number(removed) });
  }
  return [...files.values()];
};

/** Compares a folder with earlier states in a separate Git directory, so commands and folders without a repository are covered too. */
export class FolderChanges {
  readonly #gitDirectory: string;
  #repository = false;
  #prepared = false;
  #closed = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(readonly folder: string, dataDirectory: string) {
    this.#gitDirectory = path.join(dataDirectory, "changes", createHash("sha256").update(folder).digest("hex").slice(0, 24));
  }

  /** Remembers the present state as the start of the session unless one is recorded. */
  start(sessionId: string): Promise<void> {
    return this.#serial(async () => {
      if (await this.#started(sessionId)) return;
      await this.#own(["update-ref", `refs/sessions/${sessionId}`, await this.#snapshot()]);
      await this.#own(["gc", "--auto", "--quiet"]);
    });
  }

  read(sessionId: string): Promise<Changes> {
    return this.#serial(async () => {
      const tree = await this.#snapshot();
      const started = await this.#started(sessionId);
      const session = started ? await this.#compare(started, tree) : [];
      if (!this.#repository) return { session };
      const head = await git(["rev-parse", "--verify", "--quiet", "HEAD:./"], { cwd: this.folder }).then((output) => output.toString().trim(), () => EMPTY_TREE);
      return { session, uncommitted: await this.#compare(head, tree) };
    });
  }

  content(blob: string): Promise<Buffer> { return this.#own(["cat-file", "blob", blob]); }

  forget(sessionId: string): Promise<void> {
    return this.#serial(async () => { await this.#own(["update-ref", "-d", `refs/sessions/${sessionId}`]); });
  }

  /** Resolves when no Git call writes to the data folder any more. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#queue;
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(async () => { await this.#prepare(); return work(); });
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async #own(args: readonly string[], input?: string): Promise<Buffer> {
    if (this.#closed) throw new Error("The agent host was closed.");
    return git(args, { cwd: this.folder, env: { GIT_DIR: this.#gitDirectory, GIT_WORK_TREE: this.folder }, ...input === undefined ? {} : { input } });
  }

  async #prepare(): Promise<void> {
    if (this.#prepared) return;
    await mkdir(this.#gitDirectory, { recursive: true, mode: 0o700 });
    await this.#own(["init", "--quiet"]);
    const objects = await git(["rev-parse", "--path-format=absolute", "--git-path", "objects"], { cwd: this.folder }).then((output) => output.toString().trim(), () => undefined);
    this.#repository = objects !== undefined;
    await writeFile(path.join(this.#gitDirectory, "info", "exclude"), "node_modules/\n.DS_Store\n");
    await writeFile(path.join(this.#gitDirectory, "objects", "info", "alternates"), objects ? `${objects}\n` : "");
    this.#prepared = true;
  }

  async #started(sessionId: string): Promise<string | undefined> {
    return this.#own(["rev-parse", "--verify", "--quiet", `refs/sessions/${sessionId}`]).then((output) => output.toString().trim(), () => undefined);
  }

  async #snapshot(): Promise<string> {
    const user = (args: readonly string[]): Promise<Buffer> => this.#repository ? git(args, { cwd: this.folder }) : this.#own(args);
    const recorded = lines(await this.#own(["ls-files", "-z"]));
    const tracked = this.#repository ? lines(await user(["ls-files", "-z"])) : [];
    const untracked = lines(await user(["ls-files", "-z", "--others", "--exclude-standard"]));
    const known = new Set([...recorded, ...tracked]);
    const candidates = [...known, ...untracked.filter((file) => !known.has(file))];
    if (candidates.length > FILE_LIMIT) throw new Error(`The folder has more than ${FILE_LIMIT} files; its changes are not shown.`);
    const included = await Promise.all(candidates.map(async (file) => {
      const stats = await lstat(path.join(this.folder, file)).catch(() => undefined);
      if (!stats) return true;
      return stats.isSymbolicLink() || (stats.isFile() && (known.has(file) || stats.size <= UNTRACKED_SIZE_LIMIT));
    }));
    const paths = candidates.filter((_file, index) => included[index]);
    if (paths.length > 0) await this.#own(["update-index", "--add", "--remove", "--replace", "-z", "--stdin"], paths.map((file) => `${file}\0`).join(""));
    return (await this.#own(["write-tree"])).toString().trim();
  }

  async #compare(before: string, after: string): Promise<ChangedFile[]> {
    return before === after ? [] : parseDiff(await this.#own(["diff-tree", "-r", "-z", "--no-renames", "--no-ext-diff", "--raw", "--no-abbrev", "--numstat", before, after]));
  }
}
