import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { Activity, AgentBackend, BackendListener, Choice, Command, NewSession, OpenSession, SessionEvent, SessionInfo } from "@ragents/ahp";
import type { Capabilities } from "../capabilities.ts";
import { endOf } from "../claude-process.ts";
import { readCapabilities, type ClaudeOptions } from "../session.ts";
import { sessionHolders } from "../session-holders.ts";
import { SessionCatalog } from "../stored-sessions.ts";
import { ClaudeChat } from "./chat.ts";
import { EditorSessions } from "./editor-sessions.ts";
import { OwnSessions } from "./own-sessions.ts";

const LISTED_SESSIONS = 100;
const REFRESH_MS = 15_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

interface KnownSession {
  readonly info: SessionInfo;
  /** Differs from the id of the list after the conversation was cleared. */
  readonly claudeId: string;
  readonly isNew: boolean;
  readonly approvalMode?: string;
  readonly chat?: ClaudeChat | undefined;
}

export interface BackendOptions extends Omit<ClaudeOptions, "folder"> {
  /** Where models and modes are asked before a session has a folder. */
  readonly homeFolder: string;
  /** Keeps which sessions were started in the window, and the sockets shared with editors. */
  readonly dataDirectory: string;
}

const isFolder = (folder: string): Promise<boolean> => stat(folder).then((entry) => entry.isDirectory(), () => false);

/** The sessions a person works on with the installed Claude Code, in the terminal, an editor or the window. */
export class ClaudeBackend implements AgentBackend {
  readonly name = "claude";
  readonly title = "RAgents Claude";
  readonly description = "The Claude Code installed on this computer";
  readonly #catalog: SessionCatalog;
  readonly #own: OwnSessions;
  readonly #editors: EditorSessions;
  readonly #known = new Map<string, KnownSession>();
  readonly #capabilities = new Map<string, Promise<Capabilities>>();
  readonly #listeners = new Set<BackendListener>();

  private constructor(private readonly options: BackendOptions, readonly version: string) {
    this.#own = new OwnSessions(options.dataDirectory);
    this.#editors = new EditorSessions(options.dataDirectory);
    this.#catalog = new SessionCatalog(options.environment ?? process.env, LISTED_SESSIONS, ({ id, isScripted }) => !isScripted || this.#own.has(id));
  }

  static async start(options: BackendOptions): Promise<ClaudeBackend> {
    const capabilities = await readCapabilities({ ...options, folder: options.homeFolder });
    const backend = new ClaudeBackend(options, capabilities.version);
    backend.#capabilities.set(options.homeFolder, Promise.resolve(capabilities));
    await backend.#editors.start({ release: (claudeId) => backend.#release(claudeId), changed: () => backend.#follow() });
    return backend;
  }

  /** What an editor has to start instead of Claude Code to share its sessions. */
  get launcher(): string | undefined { return this.#editors.launcher; }

  async #release(claudeId: string): Promise<boolean> {
    const chat = [...this.#known.values()].find((known) => known.chat && known.claudeId === claudeId)?.chat;
    if (chat && !await chat.release()) return false;
    await Promise.all((await sessionHolders(claudeId, this.options.environment)).map(({ pid }) => endOf(pid)));
    return true;
  }

  #follow(): void {
    for (const { chat, info } of this.#known.values()) {
      void chat?.follow().catch((cause: unknown) => console.error(`The session ${info.id} could not be followed: ${cause instanceof Error ? cause.message : String(cause)}`));
    }
  }

  #capabilitiesOf(folder: string): Promise<Capabilities> {
    const known = this.#capabilities.get(folder);
    if (known) return known;
    const read = readCapabilities({ ...this.options, folder });
    this.#capabilities.set(folder, read);
    read.catch(() => this.#capabilities.delete(folder));
    return read;
  }

  async listModels(): Promise<readonly Choice[]> {
    const { models } = await this.#capabilitiesOf(this.options.homeFolder);
    return models.map(({ id, name, description }) => ({ id, title: name, description }));
  }

  async listApprovalModes(): Promise<readonly Choice[]> {
    const { permissionModes, permissionMode } = await this.#capabilitiesOf(this.options.homeFolder);
    return [...permissionModes].sort((left, right) => Number(right.id === permissionMode) - Number(left.id === permissionMode))
      .map(({ id, name }) => ({ id, title: name }));
  }

  async listCommands(folder: string): Promise<readonly Command[]> { return (await this.#capabilitiesOf(folder)).commands; }

  async listSessions(): Promise<readonly SessionInfo[]> {
    const stored = await this.#catalog.list();
    const replacements = new Set([...this.#known].flatMap(([id, { claudeId }]) => claudeId === id ? [] : [claudeId]));
    const present = await Promise.all(stored.map(({ folder }) => isFolder(folder)));
    const infos = stored.filter(({ id }, index) => present[index] && !replacements.has(id)).map(({ id, title, folder, createdAt, updatedAt }): SessionInfo => {
      const known = this.#known.get(id);
      return { id, folder, createdAt, modifiedAt: updatedAt, unread: false, title: known?.chat ? known.info.title : title, activity: known?.info.activity ?? "idle" };
    });
    const listed = new Set(infos.map(({ id }) => id));
    for (const info of infos) this.#known.set(info.id, { claudeId: info.id, isNew: false, ...this.#known.get(info.id), info });
    return [...infos, ...[...this.#known.values()].filter(({ info, chat, isNew }) => (chat || isNew) && !listed.has(info.id)).map(({ info }) => info)];
  }

  async createSession({ id, folder, approvalMode }: NewSession): Promise<void> {
    const now = new Date().toISOString();
    this.#known.set(id, {
      info: { id, folder, title: path.basename(folder), activity: "idle", unread: false, createdAt: now, modifiedAt: now },
      claudeId: UUID.test(id) ? id : randomUUID(),
      isNew: true,
      ...approvalMode === undefined ? {} : { approvalMode },
    });
  }

  async openSession(id: string, report: (event: SessionEvent) => void): Promise<OpenSession> {
    const known = this.#known.get(id);
    if (!known) throw new Error("Claude Code has no such session on this computer.");
    const { claudeId, approvalMode, isNew, info: { folder } } = known;
    const { claudePath, environment } = this.options;
    const chat = await ClaudeChat.open({
      folder,
      claudeId,
      isNew,
      editors: this.#editors,
      ...claudePath === undefined ? {} : { claudePath },
      ...environment === undefined ? {} : { environment },
      ...approvalMode === undefined ? {} : { permissionMode: approvalMode },
      report,
      onTitle: (title) => this.#change(id, { title }),
      onActivity: (activity) => this.#setActivity(id, activity),
      onReplaced: (replacement) => {
        this.#own.add(replacement);
        this.#update(id, { claudeId: replacement });
      },
    });
    this.#update(id, { chat });
    return {
      sendPrompt: async (prompt) => {
        if (isNew) this.#own.add(claudeId);
        await chat.sendPrompt(prompt);
        this.#update(id, { isNew: false });
      },
      cancel: () => chat.cancel(),
      answerQuestion: (question, answers) => chat.answerQuestion(question, answers),
      decideApproval: (tool, decision) => chat.decideApproval(tool, decision),
      setApprovalMode: async (mode) => {
        await chat.setApprovalMode(mode);
        this.#update(id, { approvalMode: mode });
      },
      close: () => {
        chat.close();
        const current = this.#known.get(id);
        if (current?.chat !== chat) return;
        this.#update(id, { chat: undefined, info: { ...current.info, activity: "idle" } });
      },
    };
  }

  /** The conversations belong to Claude Code and also appear in the terminal. */
  deleteSession(): Promise<void> { return Promise.reject(new Error("Sessions of Claude Code are not deleted here.")); }

  async markRead(): Promise<void> {}

  watch(listener: BackendListener): () => void {
    this.#listeners.add(listener);
    const timer = setInterval(() => {
      this.#follow();
      listener.sessionsChanged();
    }, REFRESH_MS).unref();
    return () => {
      clearInterval(timer);
      this.#listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    this.#editors.close();
    await Promise.all([...this.#known.values()].map(({ chat }) => chat?.stop()));
  }

  #update(id: string, change: Partial<KnownSession>): void {
    const known = this.#known.get(id);
    if (known) this.#known.set(id, { ...known, ...change });
  }

  #change(id: string, change: Partial<SessionInfo>): void {
    const known = this.#known.get(id);
    if (!known) return;
    this.#update(id, { info: { ...known.info, ...change } });
    for (const listener of this.#listeners) listener.sessionsChanged();
  }

  #setActivity(id: string, activity: Activity): void {
    if (this.#known.get(id)?.info.activity !== activity) this.#change(id, { activity });
  }
}
