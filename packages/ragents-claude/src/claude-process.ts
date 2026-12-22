import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { ClaudeError, withoutKeys } from "./errors.ts";
import { objectFrom, parseObject, textFrom, type JsonObject } from "./json.ts";

const GRACE_MS = 3000;
const OUTPUT_DRAIN_MS = 1000;
const STDERR_LENGTH = 2000;

const running = new Set<ChildProcess>();
process.on("exit", () => running.forEach((child) => child.kill()));

export interface ClaudeProcessOptions {
  readonly program: string;
  readonly args: readonly string[];
  readonly folder: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly onMessage: (message: JsonObject) => void;
  /** Called once with what is known about the end, after the last message and before open requests fail. */
  readonly onExit: (description: string) => void;
}

interface Waiter {
  readonly resolve: (response: JsonObject) => void;
  readonly reject: (error: ClaudeError) => void;
}

/** One running Claude Code: JSON lines in both directions and the control requests among them. */
export class ClaudeProcess {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #waiters = new Map<string, Waiter>();
  readonly #ended: Promise<void>;
  #requests = 0;
  #rest = "";
  #stderr = "";

  constructor(private readonly options: ClaudeProcessOptions) {
    this.#child = spawn(options.program, options.args, { cwd: options.folder, env: options.environment, stdio: "pipe", windowsHide: true });
    running.add(this.#child);
    this.#child.stdin.on("error", () => {});
    this.#child.stdout.setEncoding("utf8").on("data", (chunk: string) => this.#receive(chunk));
    this.#child.stderr.setEncoding("utf8").on("data", (chunk: string) => { this.#stderr = (this.#stderr + chunk).slice(-STDERR_LENGTH); });
    this.#ended = this.#end();
  }

  send(message: JsonObject): void {
    this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(request: JsonObject): Promise<JsonObject> {
    this.#requests += 1;
    const id = `request-${this.#requests}`;
    return new Promise((resolve, reject) => {
      this.#waiters.set(id, { resolve, reject });
      this.send({ type: "control_request", request_id: id, request });
    });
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
    for (const waiter of this.#waiters.values()) waiter.reject(new ClaudeError("stopped", `Claude Code stopped (${details}).`));
    this.#waiters.clear();
  }

  #receive(chunk: string): void {
    const lines = (this.#rest + chunk).split("\n");
    this.#rest = lines.pop() ?? "";
    for (const line of lines) {
      const message = parseObject(line);
      if (message.type === "control_response") this.#answer(objectFrom(message.response));
      else this.options.onMessage(message);
    }
  }

  #answer(response: JsonObject): void {
    const id = textFrom(response.request_id) ?? "";
    const waiter = this.#waiters.get(id);
    this.#waiters.delete(id);
    if (response.subtype === "success") waiter?.resolve(objectFrom(response.response));
    else waiter?.reject(new ClaudeError("refused", textFrom(response.error) ?? "Claude Code refused the request without a reason."));
  }
}
