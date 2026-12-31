// Started by an editor instead of Claude Code: <folder of the sockets> <claude> [arguments]. Runs without a build, so only erasable TypeScript.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { LineReader } from "../lines.ts";
import { askForSession } from "./handover.ts";
import { relaySocket } from "./protocol.ts";
import { Switchboard } from "./switchboard.ts";

const UNREAD_BYTES = 64 * 1024 * 1024;
const [folder = "", program = "", ...args] = process.argv.slice(2);

const optionOf = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Writes whole lines and stops reading while the other side does not keep up. */
const lineWriter = (source: Readable, target: Writable) => (line: string): void => {
  if (target.write(`${line}\n`) || source.isPaused()) return;
  source.pause();
  target.once("drain", () => source.resume());
};

const readLines = (source: Readable, onLine: (line: string) => void, onEnd: () => void): void => {
  const lines = new LineReader();
  source.setEncoding("utf8").on("data", (chunk: string) => lines.read(chunk).forEach(onLine)).on("end", () => {
    if (lines.rest) onLine(lines.rest);
    onEnd();
  });
};

const listen = (switchboard: Switchboard, pid: number): void => {
  for (const name of readdirSync(folder)) if (/^\d+\.sock$/.test(name) && !isAlive(Number.parseInt(name, 10))) rmSync(path.join(folder, name), { force: true });
  const file = relaySocket(folder, pid);
  rmSync(file, { force: true });
  process.on("exit", () => rmSync(file, { force: true }));
  createServer((socket) => {
    const lines = new LineReader();
    const { receive, leave } = switchboard.join((line) => {
      socket.write(`${line}\n`);
      if (socket.writableLength > UNREAD_BYTES) socket.destroy();
    });
    socket.setEncoding("utf8").on("data", (chunk: string) => lines.read(chunk).forEach(receive)).on("close", leave).on("error", leave);
  }).on("error", (cause) => console.error(`The Agents window cannot share this session: ${cause.message}`))
    .listen(file, () => chmodSync(file, 0o600)).unref();
};

const relay = (child: ChildProcess & { readonly stdin: Writable; readonly stdout: Readable }): void => {
  const switchboard = new Switchboard({
    claude: lineWriter(process.stdin, child.stdin),
    editor: lineWriter(child.stdout, process.stdout),
    onReady: () => {
      try {
        listen(switchboard, child.pid!);
      } catch (cause) {
        console.error(`The Agents window cannot share this session: ${(cause as Error).message}`);
      }
    },
  });
  child.stdin.on("error", () => {});
  process.stdout.on("error", () => {});
  readLines(process.stdin, (line) => switchboard.fromEditor(line), () => child.stdin.end());
  readLines(child.stdout, (line) => switchboard.fromClaude(line), () => {});
};

const main = async (): Promise<void> => {
  const streams = optionOf("--input-format") === "stream-json" && optionOf("--output-format") === "stream-json";
  const session = args.includes("--fork-session") ? undefined : optionOf("--resume");
  if (streams && session !== undefined && !await askForSession(folder, session)) {
    console.error("This session is at work in the Agents window. Wait for the end of its turn or cancel it there, then open the session here again.");
    process.exit(1);
  }
  const child = streams ? spawn(program, args, { stdio: ["pipe", "pipe", "inherit"] }) : spawn(program, args, { stdio: "inherit" });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, () => child.kill(signal));
  child.on("error", (cause) => {
    console.error(`${program} could not be started: ${cause.message}`);
    process.exit(127);
  });
  child.on("close", (code, signal) => process.stdout.write("", () => {
    if (signal === null) process.exit(code ?? 1);
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  }));
  if (child.stdin && child.stdout) relay(child as Parameters<typeof relay>[0]);
};

void main();
