import { rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import * as playwright from "playwright-core";
import { insecureHostsOf } from "../../packages/browser/src/certificates.ts";
import { BROWSER_OPERATIONS, type BrowserStep } from "../../packages/browser/src/contract.ts";
import { browserExecutable, startChromium } from "../../packages/browser/src/launch.ts";
import { browserOperations } from "../../packages/browser/src/operations.ts";
import { BrowserPages } from "../../packages/browser/src/pages.ts";
import type { BrowserWording } from "../../packages/browser/src/wording.ts";
import { addressOf, folderOf, type Reply, type Request } from "./session.ts";

const TIMEOUT_MS = 15_000;
const CHECK_TIMEOUT_MS = 5_000;
export const IDLE_MINUTES = 30;

const wording: BrowserWording = {
  owner: "name",
  navigate: "open",
  snapshot: "snapshot",
  check: "check",
  operate: "act",
  shownOperate: "act with --caption",
  close: "close",
  executableVariable: "BROWSER_EXECUTABLE_PATH",
  executable: "browser-control install fetches Chromium; BROWSER_EXECUTABLE_PATH in the environment names an existing Chrome.",
  sandboxVariable: "BROWSER_CHROMIUM_SANDBOX",
  sandboxName: "BROWSER_CHROMIUM_SANDBOX",
  sandboxValues: "\"1\" or \"0\"",
  sandboxSetting: "it is \"0\" in the environment then.",
  insecureHostsVariable: "BROWSER_INSECURE_HOSTS",
  insecureHostsName: "BROWSER_INSECURE_HOSTS",
  insecureHostsSetting: "it comes as JSON from the environment.",
  insecureHostsPlace: "in the environment of browser-control open",
};

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Reads the one line a client sends. */
const lineOf = (socket: Socket): Promise<string> => new Promise((resolve, reject) => {
  const parts: Buffer[] = [];
  socket.on("data", (part: Buffer) => {
    parts.push(part);
    if (part.at(-1) === 10) resolve(Buffer.concat(parts).toString("utf8"));
  });
  socket.once("error", reject);
  socket.once("close", () => reject(new Error("The client ended without a request.")));
});

/** Holds the browser of one name open and works off what arrives at its address until it is closed or nobody needs it. */
export const serve = (name: string): void => {
  const pages = new BrowserPages({
    wording,
    launch: async (_owner, visible) => startChromium({
      playwright, wording, visible,
      executablePath: await browserExecutable(playwright, wording),
      environment: process.env,
      timeoutMs: TIMEOUT_MS,
    }),
    insecureHosts: () => insecureHostsOf(wording),
    timeoutMs: TIMEOUT_MS,
    checkTimeoutMs: CHECK_TIMEOUT_MS,
  });
  const operations = browserOperations(pages, (message) => new Error(message));
  const server = createServer((socket) => {
    void lineOf(socket).then((line) => answer(JSON.parse(line) as Request)).then(
      (reply) => socket.end(JSON.stringify(reply)),
      (error: unknown) => socket.end(JSON.stringify({ error: messageOf(error) })),
    );
    socket.on("error", () => undefined);
  });
  const stop = async (): Promise<void> => {
    try { await pages.shutdown(); }
    finally { await rm(folderOf(name), { recursive: true, force: true }); }
  };
  const end = (): void => { void stop().then(() => process.exit(0), (error: unknown) => { console.error(messageOf(error)); process.exit(1); }); };
  let idle = setTimeout(end, IDLE_MINUTES * 60_000);
  const answer = async ({ operation, input }: Request): Promise<Reply> => {
    if (operation === BROWSER_OPERATIONS.state) return { result: null, page: pages.state(name) };
    if (operation === BROWSER_OPERATIONS.close) {
      await stop();
      setImmediate(() => server.close(() => process.exit(0)));
      return { result: null, page: null };
    }
    try { return await operations[operation]({ owner: name, input }) as BrowserStep<unknown>; }
    finally {
      clearTimeout(idle);
      idle = setTimeout(end, IDLE_MINUTES * 60_000);
    }
  };
  process.on("SIGINT", end);
  process.on("SIGTERM", end);
  server.once("error", (error) => { console.error(error.message); process.exit(1); });
  server.listen(addressOf(name));
};
