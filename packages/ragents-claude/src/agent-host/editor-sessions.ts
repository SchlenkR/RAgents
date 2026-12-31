import { existsSync, watch, type FSWatcher } from "node:fs";
import { mkdir } from "node:fs/promises";
import type { Server } from "node:net";
import { answerEditors } from "../relay/handover.ts";
import { writeLauncher } from "../relay/launcher.ts";
import { relayFolder, relaySocket, SOCKET_PATH_LENGTH, windowSocket } from "../relay/protocol.ts";
import { placeOf, type SessionHolder } from "../session-holders.ts";
import type { Editors } from "./chat.ts";

const TAKEOVER_MS = 15_000;
const SETTLE_MS = 200;

export interface EditorListener {
  /** An editor wants to continue the session; false refuses while it is at work here. */
  readonly release: (claudeId: string) => Promise<boolean>;
  /** The relay of an editor came or went. */
  readonly changed: () => void;
}

/** The meeting point with editors that start Claude Code through the relay. */
export class EditorSessions implements Editors {
  readonly #folder: string;
  readonly #takeovers = new Map<string, number>();
  #server: Server | undefined;
  #watcher: FSWatcher | undefined;
  #timer: NodeJS.Timeout | undefined;
  #launcher: string | undefined;

  constructor(private readonly dataDirectory: string) {
    this.#folder = relayFolder(dataDirectory);
  }

  /** The program for the setting claudeCode.claudeProcessWrapper; not on Windows, where scripts and sockets work differently. */
  get launcher(): string | undefined {
    return this.#launcher;
  }

  async start({ release, changed }: EditorListener): Promise<void> {
    if (process.platform === "win32") return;
    if (Buffer.byteLength(windowSocket(this.#folder)) > SOCKET_PATH_LENGTH) throw new Error(`The path ${this.#folder} is too long for a socket; choose a shorter --data-dir.`);
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    this.#server = await answerEditors(this.#folder, async (claudeId) => {
      const isFree = await release(claudeId);
      if (isFree) this.#takeovers.set(claudeId, Date.now() + TAKEOVER_MS);
      return isFree;
    });
    this.#launcher = await writeLauncher(this.dataDirectory);
    this.#watcher = watch(this.#folder, () => { this.#timer ??= setTimeout(() => { this.#timer = undefined; changed(); }, SETTLE_MS).unref(); });
  }

  socketOf(pid: number): string | undefined {
    const file = relaySocket(this.#folder, pid);
    return existsSync(file) ? file : undefined;
  }

  isTakingOver(claudeId: string): boolean {
    return (this.#takeovers.get(claudeId) ?? 0) > Date.now();
  }

  tookOver(claudeId: string): void {
    this.#takeovers.delete(claudeId);
  }

  inUse(holder: SessionHolder): string {
    const hint = this.#launcher !== undefined && holder.entrypoint === "claude-vscode"
      ? ` To use it in both windows, set claudeCode.claudeProcessWrapper to ${this.#launcher} in the user settings of VS Code and reload its window.` : "";
    return `This session is open ${placeOf(holder)}, so the message was not sent. Continue there, or close it there and send the message again.${hint}`;
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#watcher?.close();
    this.#server?.close();
  }
}
