import { spawn } from "node:child_process";
import { lstat, mkdir, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BROWSER_OPERATIONS, type BrowserPageState } from "../../packages/browser/src/contract.ts";

export interface Request {
  readonly operation: typeof BROWSER_OPERATIONS[keyof typeof BROWSER_OPERATIONS];
  readonly input: unknown;
}

export interface Reply {
  readonly result: unknown;
  readonly page: BrowserPageState | null;
}

const START_LIMIT_MS = 20_000;
const START_POLL_MS = 50;
export const LAUNCHER = fileURLToPath(new URL("../package/browser-control.mjs", import.meta.url));
export const SERVE = "--serve";

const windows = process.platform === "win32";
/** Short, because a socket path has at most 104 bytes on macOS. */
const root = windows ? path.join(tmpdir(), "browser-control") : `/tmp/browser-control-${process.getuid!()}`;

export const folderOf = (name: string): string => path.join(root, name);
export const addressOf = (name: string): string => windows ? `\\\\.\\pipe\\browser-control-${userInfo().username}-${name}` : path.join(folderOf(name), "socket");

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;
const nobodyListens = (error: unknown): boolean => ["ENOENT", "ECONNREFUSED"].includes(codeOf(error) ?? "");

const send = (name: string, request: Request): Promise<Reply> => new Promise((resolve, reject) => {
  const socket = connect(addressOf(name));
  const parts: Buffer[] = [];
  socket.once("error", reject);
  socket.on("data", (part: Buffer) => parts.push(part));
  socket.once("end", () => {
    const answer = Buffer.concat(parts).toString("utf8");
    if (answer === "") { reject(new Error(`The browser ${name} ended without an answer.`)); return; }
    const { error, ...reply } = JSON.parse(answer) as Reply & { error?: string };
    if (error === undefined) resolve(reply); else reject(new Error(error));
  });
  socket.write(`${JSON.stringify(request)}\n`);
});

/** Sends one operation to an open browser. */
export const ask = async (name: string, request: Request): Promise<Reply> => {
  try { return await send(name, request); }
  catch (error) {
    if (!nobodyListens(error)) throw error;
    throw new Error(`No browser ${name} is open. Open it with: browser-control ${name} open <address>`, { cause: error });
  }
};

const answers = (name: string): Promise<boolean> => send(name, { operation: BROWSER_OPERATIONS.state, input: null })
  .then(() => true, (error: unknown) => { if (nobodyListens(error)) return false; throw error; });

/** The sockets give control over the browsers, so their folder belongs to this user alone. */
const prepareRoot = async (): Promise<void> => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (windows) return;
  const { mode, uid, isDirectory } = await lstat(root).then((stats) => ({ mode: stats.mode, uid: stats.uid, isDirectory: stats.isDirectory() }));
  if (!isDirectory || uid !== process.getuid!() || (mode & 0o077) !== 0) throw new Error(`${root} must be a folder that only you can access.`);
};

const runs = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return codeOf(error) === "EPERM"; }
};

/** Takes the folder of a name; what a crashed browser left there is removed. */
const claim = async (name: string): Promise<string> => {
  const folder = folderOf(name);
  const create = async (): Promise<boolean> => mkdir(folder).then(() => true, (error: unknown) => { if (codeOf(error) === "EEXIST") return false; throw error; });
  if (!await create()) {
    const pid = Number(await readFile(path.join(folder, "pid"), "utf8").catch(() => "0"));
    if (pid > 0 && runs(pid)) throw new Error(`The browser ${name} is being opened or no longer answers (process ${pid}). Use another name.`);
    await rm(folder, { recursive: true, force: true });
    if (!await create()) throw new Error(`The browser ${name} is being opened by another process. Use another name.`);
  }
  await writeFile(path.join(folder, "pid"), String(process.pid));
  return folder;
};

/** Starts the background process that holds the browser and waits until it listens. */
const start = async (name: string, folder: string): Promise<void> => {
  const log = await open(path.join(folder, "log"), "w");
  const child = spawn(process.execPath, [LAUNCHER, SERVE, name], { cwd: folder, detached: true, windowsHide: true, stdio: ["ignore", log.fd, log.fd] });
  await log.close();
  const ended = new Promise<string>((resolve) => {
    child.once("error", (error) => resolve(error.message));
    child.once("exit", (code) => resolve(`code ${code}`));
  });
  if (child.pid !== undefined) await writeFile(path.join(folder, "pid"), String(child.pid));
  const deadline = Date.now() + START_LIMIT_MS;
  while (!await answers(name)) {
    const reason = await Promise.race([ended, wait(START_POLL_MS)]);
    if (reason === undefined && Date.now() < deadline) continue;
    child.kill();
    const output = await readFile(path.join(folder, "log"), "utf8");
    await rm(folder, { recursive: true, force: true });
    throw new Error(`The browser ${name} did not start (${reason ?? "no answer in time"}).${output ? `\n${output.trim()}` : ""}`);
  }
  child.unref();
};

/** Opens a browser under a free name; without its first page it does not stay open. */
export const openBrowser = async (name: string, request: Request): Promise<Reply> => {
  await prepareRoot();
  if (await answers(name)) throw new Error(`The browser ${name} is already open. Use another name, or show another page in it with: browser-control ${name} goto <address>`);
  await start(name, await claim(name));
  try { return await ask(name, request); }
  catch (error) {
    await ask(name, { operation: BROWSER_OPERATIONS.close, input: null });
    throw error;
  }
};

/** The open browsers with the page each one shows. */
export const openBrowsers = async (): Promise<readonly { name: string; url: string }[]> => {
  const names = await readdir(root).catch((error: unknown): string[] => { if (codeOf(error) === "ENOENT") return []; throw error; });
  const states = await Promise.all(names.map((name) => send(name, { operation: BROWSER_OPERATIONS.state, input: null })
    .then(({ page }) => ({ name, url: page?.url ?? "" }), (error: unknown) => { if (nobodyListens(error)) return undefined; throw error; })));
  return states.filter((state) => state !== undefined);
};
