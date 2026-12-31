import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { ControlChannel, type ClaudeConnection } from "./control-channel.ts";
import { ClaudeError, withoutKeys } from "./errors.ts";
import type { JsonObject } from "./json.ts";

const GRACE_MS = 3000;
const OUTPUT_DRAIN_MS = 1000;
const STDERR_LENGTH = 2000;

const running = new Map<ChildProcess, Promise<void>>();
process.on("exit", () => running.forEach((_ended, child) => child.kill()));

/** Resolves when a Claude Code that this program started has ended; undefined for every other process. */
export const endOf = (pid: number): Promise<void> | undefined => [...running].find(([child]) => child.pid === pid)?.[1];

export interface ClaudeProcessOptions {
  readonly program: string;
  readonly args: readonly string[];
  readonly folder: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly onMessage: (message: JsonObject) => void;
  /** Called once with what is known about the end, after the last message and before open requests fail. */
  readonly onExit: (description: string) => void;
}

/** One Claude Code that this program started. */
export class ClaudeProcess implements ClaudeConnection {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #channel: ControlChannel;
  readonly #ended: Promise<void>;
  #stderr = "";

  constructor(private readonly options: ClaudeProcessOptions) {
    this.#child = spawn(options.program, options.args, { cwd: options.folder, env: options.environment, stdio: "pipe", windowsHide: true });
    this.#channel = new ControlChannel((text) => this.#child.stdin.write(text), options.onMessage);
    this.#child.stdin.on("error", () => {});
    this.#child.stdout.setEncoding("utf8").on("data", (chunk: string) => this.#channel.receive(chunk));
    this.#child.stderr.setEncoding("utf8").on("data", (chunk: string) => { this.#stderr = (this.#stderr + chunk).slice(-STDERR_LENGTH); });
    this.#ended = this.#end();
    running.set(this.#child, this.#ended);
  }

  send(message: JsonObject): void {
    this.#channel.send(message);
  }

  request(request: JsonObject): Promise<JsonObject> {
    return this.#channel.request(request);
  }

  /** Ends the input and waits; a Claude Code that keeps running is terminated. */
  async stop(): Promise<void> {
    this.#child.stdin.end();
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (await this.#endsWithin(GRACE_MS)) return;
      this.#child.kill(signal);
    }
    await this.#ended;
  }

  async #endsWithin(milliseconds: number): Promise<boolean> {
    const timer = new AbortController();
    const ended = await Promise.race([this.#ended.then(() => true), delay(milliseconds, false, { signal: timer.signal })]);
    timer.abort();
    return ended;
  }

  async #end(): Promise<void> {
    const closed = once(this.#child, "close").catch(() => {});
    const description = await new Promise<string>((resolve) => {
      this.#child.once("error", (error) => resolve(error.message));
      this.#child.once("exit", (code, signal) => resolve(signal ? `signal ${signal}` : `exit code ${code}`));
    });
    await Promise.race([closed, delay(OUTPUT_DRAIN_MS, undefined, { ref: false })]);
    running.delete(this.#child);
    const details = [description, withoutKeys(this.#stderr.trim())].filter(Boolean).join(": ");
    this.options.onExit(details);
    this.#channel.end(new ClaudeError("stopped", `Claude Code stopped (${details}).`));
  }
}
