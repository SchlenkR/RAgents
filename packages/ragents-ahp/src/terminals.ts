import { chmod, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { ActionType, TerminalClaimKind, TerminalLifecycleStatus, terminalReducer, type ActionOrigin, type CommandMap, type StateAction, type TerminalAction, type TerminalInfo,
  type TerminalState } from "@microsoft/agent-host-protocol";
import type { IPty } from "node-pty";
import { invalidParams, messageOf } from "./error.ts";
import { fileUri, pathOf } from "./files.ts";

const PREFIX = "ahp-terminal:/";
const OUTPUT_LIMIT = 1024 * 1024;
const OUTPUT_DELAY_MS = 8;
const DEFAULT_SIZE = { cols: 80, rows: 24 };
const SIZE_LIMIT = 1_000;

interface Terminal {
  readonly process: IPty;
  state: TerminalState;
  output: string;
  flush: NodeJS.Timeout | undefined;
}

export interface TerminalsOptions {
  publish(channel: string, action: StateAction, origin?: ActionOrigin): void;
  listChanged(): void;
}

const loadPty = async (): Promise<typeof import("node-pty")> => {
  try {
    const helper = path.join(path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json")), "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper");
    // The package ships this program without the right to run it.
    await chmod(helper, 0o755).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "ENOENT") throw cause; });
    return await import("node-pty");
  } catch (cause) { throw new Error(`Terminals are not available here, node-pty could not be loaded: ${messageOf(cause)}`); }
};

const shell = (): { readonly file: string; readonly args: string[] } => process.platform === "win32"
  ? { file: "powershell.exe", args: [] }
  : { file: process.env.SHELL || userInfo().shell || "/bin/sh", args: ["-l"] };

/** A program started at login has no language, and shells then break characters outside ASCII. */
const environment = (): Record<string, string | undefined> => ({
  ...process.env, COLORTERM: "truecolor", ...process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG ? {} : { LANG: "en_US.UTF-8" },
});

const isSize = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= SIZE_LIMIT;

const withoutOldOutput = (state: TerminalState): TerminalState => {
  const [part] = state.content;
  return part?.type === "unclassified" && part.value.length > 2 * OUTPUT_LIMIT ? { ...state, content: [{ ...part, value: part.value.slice(-OUTPUT_LIMIT) }] } : state;
};

/** The shells the user opens in the window; they belong to no session. */
export class Terminals {
  readonly #terminals = new Map<string, Terminal>();

  constructor(private readonly options: TerminalsOptions) {}

  get channels(): readonly string[] { return [...this.#terminals.keys()]; }
  get infos(): TerminalInfo[] { return [...this.#terminals].map(([resource, { state: { title, claim, lifecycle } }]) => ({ resource, title, claim, lifecycle })); }

  has(channel: string): boolean { return this.#terminals.has(channel); }

  /** Sends waiting output first, so that a new subscriber does not get it twice. */
  stateOf(channel: string): TerminalState | undefined {
    this.#sendOutput(channel);
    return this.#terminals.get(channel)?.state;
  }

  async create({ channel, claim, name, cwd, cols, rows }: CommandMap["createTerminal"]["params"]): Promise<null> {
    if (!channel.startsWith(PREFIX) || channel.length > 200) throw invalidParams(`The terminal URI is not valid: ${channel}`);
    if (claim?.kind !== TerminalClaimKind.Client) throw invalidParams("Only a client can open a terminal here.");
    const folder = cwd === undefined ? homedir() : pathOf(cwd);
    if (!await stat(folder).then((entry) => entry.isDirectory(), () => false)) throw invalidParams(`Not a folder: ${folder}`);
    const { spawn } = await loadPty();
    if (this.has(channel)) throw invalidParams("The terminal already exists.");
    const size = isSize(cols) && isSize(rows) ? { cols, rows } : DEFAULT_SIZE;
    const { file, args } = shell();
    const process = spawn(file, args, { name: "xterm-256color", cwd: folder, env: environment(), ...size });
    this.#terminals.set(channel, {
      process, output: "", flush: undefined,
      state: { title: name || path.basename(file), cwd: fileUri(folder), ...size, content: [], lifecycle: { status: TerminalLifecycleStatus.Running }, claim, isPty: true },
    });
    process.onData((data) => this.#takeOutput(channel, data));
    process.onExit(({ exitCode }) => {
      if (!this.has(channel)) return;
      this.#sendOutput(channel);
      this.#apply(channel, { type: ActionType.TerminalExited, exitCode });
      this.options.listChanged();
    });
    this.options.listChanged();
    return null;
  }

  dispose(channel: string): void {
    const terminal = this.#terminals.get(channel);
    if (!terminal) return;
    this.#terminals.delete(channel);
    clearTimeout(terminal.flush);
    if (terminal.state.lifecycle.status === TerminalLifecycleStatus.Running) terminal.process.kill();
    this.options.listChanged();
  }

  close(): void { for (const channel of this.channels) this.dispose(channel); }

  dispatch(channel: string, action: StateAction, origin: ActionOrigin): void {
    const { process, state } = this.#terminals.get(channel)!;
    const isRunning = state.lifecycle.status === TerminalLifecycleStatus.Running;
    switch (action.type) {
      case ActionType.TerminalInput:
        if (typeof action.data !== "string") throw new Error("The input is not text.");
        if (isRunning) process.write(action.data);
        break;
      case ActionType.TerminalResized:
        if (!isSize(action.cols) || !isSize(action.rows)) throw new Error("The size of the terminal is not valid.");
        if (isRunning) process.resize(action.cols, action.rows);
        break;
      case ActionType.TerminalCleared: this.#sendOutput(channel); break;
      case ActionType.TerminalTitleChanged:
      case ActionType.TerminalClaimed: break;
      default: throw new Error(`A terminal does not support ${action.type}.`);
    }
    this.#apply(channel, action, origin);
    if (action.type === ActionType.TerminalTitleChanged || action.type === ActionType.TerminalClaimed) this.options.listChanged();
  }

  #takeOutput(channel: string, data: string): void {
    const terminal = this.#terminals.get(channel);
    if (!terminal) return;
    terminal.output += data;
    terminal.flush ??= setTimeout(() => this.#sendOutput(channel), OUTPUT_DELAY_MS);
  }

  #sendOutput(channel: string): void {
    const terminal = this.#terminals.get(channel);
    if (!terminal) return;
    clearTimeout(terminal.flush);
    terminal.flush = undefined;
    const data = terminal.output;
    terminal.output = "";
    if (data) this.#apply(channel, { type: ActionType.TerminalData, data });
  }

  #apply(channel: string, action: TerminalAction, origin?: ActionOrigin): void {
    const terminal = this.#terminals.get(channel)!;
    terminal.state = withoutOldOutput(terminalReducer(terminal.state, action));
    this.options.publish(channel, action, origin);
  }
}
