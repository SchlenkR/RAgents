import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { configFolder } from "./config-folder.ts";
import { parseObject, textFrom } from "./json.ts";

const run = promisify(execFile);
const END_POLL_MS = 100;
const PLACES: Readonly<Record<string, string>> = { cli: "in a terminal", "claude-vscode": "in the Claude Code panel of VS Code" };

/** A running Claude Code that has a session open. */
export interface SessionHolder {
  readonly pid: number;
  readonly entrypoint: string;
  /** A turn is running there, or it waits for an answer. */
  readonly isBusy: boolean;
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The start of a process in the form Claude Code noted it: clock ticks from /proc, otherwise the UTC date of ps. */
const startOf = async (pid: number, noted: string): Promise<string | undefined> => {
  if (/^\d+$/.test(noted)) return (await readFile(`/proc/${pid}/stat`, "utf8")).split(") ").at(-1)?.split(" ")[19];
  return (await run("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" } })).stdout;
};

const normalized = (text: string): string => text.trim().replace(/\s+/g, " ");

/** Whether the process is the noted one and not a later one with the same number; unknown counts as yes. */
const isNoted = async (pid: number, noted: string | undefined): Promise<boolean> => {
  if (!isAlive(pid)) return false;
  if (noted === undefined) return true;
  const start = await startOf(pid, noted).catch(() => undefined);
  return start === undefined ? isAlive(pid) : normalized(start) === normalized(noted);
};

/** The processes that have the session open, from the notes that every running Claude Code keeps in sessions/<pid>.json. */
export const sessionHolders = async (id: string, environment: NodeJS.ProcessEnv = process.env): Promise<readonly SessionHolder[]> => {
  const folder = path.join(configFolder(environment), "sessions");
  const names = (await readdir(folder).catch((): string[] => [])).filter((name) => /^\d+\.json$/.test(name));
  const holders = await Promise.all(names.map(async (name): Promise<readonly SessionHolder[]> => {
    const pid = Number.parseInt(name, 10);
    const note = parseObject(await readFile(path.join(folder, name), "utf8").catch(() => ""));
    if (note.sessionId !== id || !await isNoted(pid, textFrom(note.procStart))) return [];
    return [{ pid, entrypoint: textFrom(note.entrypoint) ?? "", isBusy: (textFrom(note.status) ?? "idle") !== "idle" }];
  }));
  return holders.flat();
};

/** Asks the process that has the session open to end, never by force; false if it still runs after the given time. */
export const endHolder = async (id: string, pid: number, milliseconds: number, environment: NodeJS.ProcessEnv = process.env): Promise<boolean> => {
  if (!(await sessionHolders(id, environment)).some((holder) => holder.pid === pid)) return true;
  try { process.kill(pid, "SIGTERM"); } catch { return !isAlive(pid); }
  const deadline = Date.now() + milliseconds;
  while (isAlive(pid)) {
    if (Date.now() > deadline) return false;
    await delay(END_POLL_MS);
  }
  return true;
};

export const placeOf = ({ pid, entrypoint }: SessionHolder): string =>
  `${PLACES[entrypoint] ?? `in another program${entrypoint ? ` (${entrypoint})` : ""}`}, process ${pid}`;
