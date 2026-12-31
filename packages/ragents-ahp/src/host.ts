import { randomUUID } from "node:crypto";
import type { FSWatcher } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ActionType, AhpErrorCodes, isActionKnownToVersion, JsonRpcErrorCodes, MessageAttachmentKind, negotiateProtocolVersion, PathStyle, ReconnectResultType,
  SUPPORTED_PROTOCOL_VERSIONS, type ActionEnvelope, type ActionOrigin, type CommandMap, type CreateResourceWatchParams, type CreateResourceWatchResult,
  type DispatchActionParams, type InitializeParams, type InitializeResult, type ReconnectParams, type ReconnectResult, type RootState, type ResourceWatchState,
  type SessionSummary, type Snapshot, type StateAction, type SubscribeResult } from "@microsoft/agent-host-protocol";
import type { AgentBackend, Choice, SessionInfo } from "./backend.ts";
import { invalidParams, messageOf, notFound, ProtocolError } from "./error.ts";
import { Files, fileUri, pathOf } from "./files.ts";
import { FolderChanges } from "./folder-changes.ts";
import { Terminals } from "./terminals.ts";
import { changedKeys, CHAT_PREFIX, configSchemaOf, configValuesOf, Session, SESSION_PREFIX, type SessionHost } from "./session.ts";

const ROOT = "ahp-root://";
const WATCH_PREFIX = "ahp-resource-watch:/";
const REPLAY_LIMIT = 10_000;
const REFRESH_DELAY_MS = 100;
const IDLE_CLOSE_MS = 5 * 60_000;

/** A rejected action may be of a kind this host does not know; its sender does. */
const isReadable = ({ action, rejectionReason }: ActionEnvelope, version: string): boolean => rejectionReason !== undefined || isActionKnownToVersion(action, version);

/** One connected client as the host sees it. */
export interface Client {
  id: string | undefined;
  version: string | undefined;
  readonly channels: Set<string>;
  notify(method: string, params: unknown): void;
}

interface Watch {
  readonly watcher: FSWatcher;
  readonly state: ResourceWatchState;
}

/** The state all clients share: sessions, their channels and the order of actions. */
export class AgentHost implements SessionHost {
  readonly files = new Files(() => [...this.#sessions.values()].map(({ info }) => info.folder));
  readonly #sessions = new Map<string, Session>();
  readonly #changes = new Map<string, FolderChanges>();
  readonly #clients = new Set<Client>();
  readonly #watches = new Map<string, Watch>();
  readonly #idle = new Map<Session, NodeJS.Timeout>();
  readonly #terminals = new Terminals({
    publish: (channel, action, origin) => {
      this.#terminalChanges.set(channel, this.#sequence + 1);
      this.#deliver({ channel, action, serverSeq: this.#sequence += 1, origin });
    },
    listChanged: () => this.publish(ROOT, { type: ActionType.RootTerminalsChanged, terminals: this.#terminals.infos }),
  });
  /** Terminal output is not kept for reconnects; a client that missed some gets the state instead. */
  readonly #terminalChanges = new Map<string, number>();
  readonly #idleTerminals = new Map<string, NodeJS.Timeout>();
  readonly #announced = new Map<string, SessionSummary>();
  /** Created here and not yet in the backend's list. */
  readonly #unlisted = new Set<string>();
  /** Starts with the time, so that a client of an earlier process never takes new actions for known ones. */
  #sequence = Date.now();
  #replayFrom = this.#sequence;
  #replay: ActionEnvelope[] = [];
  #models: readonly Choice[] = [];
  #approvalModes: readonly Choice[] = [];
  #lost: string | undefined;
  #refreshTimer: NodeJS.Timeout | undefined;
  #refreshing: Promise<void> | undefined;
  #release: (() => void) | undefined;

  constructor(readonly backend: AgentBackend, readonly dataDirectory: string) {}

  get sequence(): number { return this.#sequence; }
  get lost(): string | undefined { return this.#lost; }
  get approvalModes(): readonly Choice[] { return this.#approvalModes; }

  async start(): Promise<void> {
    [this.#models, this.#approvalModes] = await Promise.all([this.backend.listModels(), this.backend.listApprovalModes()]);
    await this.#refresh();
    this.#release = this.backend.watch({
      sessionsChanged: () => this.#scheduleRefresh(),
      connectionLost: (reason) => {
        this.#lost = reason;
        const watched = this.#watchedSessions();
        for (const session of this.#sessions.values()) if (session.isOpen || (!session.draft && watched.has(session.info.id))) session.connectionLost(reason);
      },
      connectionRestored: () => {
        this.#lost = undefined;
        this.#scheduleRefresh();
        this.#openWatched();
        void this.#reloadModels().catch((cause: unknown) => console.error(messageOf(cause)));
      },
    });
  }

  async close(): Promise<void> {
    this.#release?.();
    clearTimeout(this.#refreshTimer);
    for (const timer of this.#idle.values()) clearTimeout(timer);
    for (const timer of this.#idleTerminals.values()) clearTimeout(timer);
    this.#terminals.close();
    for (const { watcher } of this.#watches.values()) watcher.close();
    for (const session of this.#sessions.values()) session.close();
    await Promise.all([...this.#changes.values()].map((changes) => changes.close()));
  }

  publish(channel: string, action: StateAction, origin?: ActionOrigin, rejectionReason?: string): void {
    const envelope: ActionEnvelope = { channel, action, serverSeq: this.#sequence += 1, origin, ...rejectionReason === undefined ? {} : { rejectionReason } };
    this.#replay.push(envelope);
    if (this.#replay.length > 2 * REPLAY_LIMIT) {
      this.#replay = this.#replay.slice(-REPLAY_LIMIT);
      this.#replayFrom = this.#replay[0]!.serverSeq - 1;
    }
    this.#deliver(envelope);
  }

  #deliver(envelope: ActionEnvelope): void {
    const { channel, origin, rejectionReason } = envelope;
    for (const client of this.#clients) {
      if ((client.channels.has(channel) || (rejectionReason !== undefined && client.id === origin?.clientId)) && isReadable(envelope, client.version!)) client.notify("action", envelope);
    }
  }

  #notifyRoot(method: string, params: object): void {
    for (const client of this.#clients) if (client.channels.has(ROOT)) client.notify(method, { channel: ROOT, ...params });
  }

  summaryChanged(session: Session): void {
    const before = this.#announced.get(session.uri);
    if (!before) return;
    this.#announced.set(session.uri, session.summary);
    this.#notifyRoot("root/sessionSummaryChanged", { session: session.uri, changes: changedKeys(before, session.summary) });
  }

  created(session: Session): void {
    this.#unlisted.add(session.info.id);
    this.#announce(session);
  }

  #announce(session: Session): void {
    this.#announced.set(session.uri, session.summary);
    this.#notifyRoot("root/sessionAdded", { summary: session.summary });
  }

  #scheduleRefresh(): void {
    this.#refreshTimer ??= setTimeout(() => {
      this.#refreshTimer = undefined;
      void this.#refresh().catch((cause: unknown) => { if (!this.#lost) console.error(`The session list could not be read: ${messageOf(cause)}`); });
    }, REFRESH_DELAY_MS).unref();
  }

  /** Reads the list again; calls that arrive meanwhile wait for a later read. */
  async #refresh(): Promise<void> {
    while (this.#refreshing) await this.#refreshing.catch(() => undefined);
    this.#refreshing = this.backend.listSessions().then((sessions) => this.#take(sessions)).finally(() => { this.#refreshing = undefined; });
    await this.#refreshing;
  }

  #take(infos: readonly SessionInfo[]): void {
    const listed = new Set(infos.map(({ id }) => id));
    for (const info of infos) {
      this.#unlisted.delete(info.id);
      const known = this.#sessions.get(info.id);
      if (known && !known.draft) { known.update(info); continue; }
      if (known) continue;
      const session = new Session(this, info, this.#changesOf(info.folder), false);
      this.#sessions.set(info.id, session);
      this.#announce(session);
    }
    for (const [id, session] of this.#sessions) if (!listed.has(id) && !session.draft && !this.#unlisted.has(id)) this.#remove(session);
  }

  #changesOf(folder: string): FolderChanges {
    const changes = this.#changes.get(folder) ?? new FolderChanges(folder, this.dataDirectory);
    this.#changes.set(folder, changes);
    return changes;
  }

  #remove(session: Session): void {
    this.#sessions.delete(session.info.id);
    this.#unlisted.delete(session.info.id);
    clearTimeout(this.#idle.get(session));
    this.#idle.delete(session);
    session.close();
    void session.changes.forget(session.info.id).catch(() => undefined);
    if (this.#announced.delete(session.uri)) this.#notifyRoot("root/sessionRemoved", { session: session.uri });
    for (const client of this.#clients) for (const channel of client.channels) if (this.#sessionIdOf(channel) === session.info.id) client.channels.delete(channel);
  }

  #root(): RootState {
    const { name, title, description } = this.backend;
    return { agents: [{ provider: name, displayName: title, description, models: this.#models.map((model) => ({ id: model.id, provider: name, name: model.title })) }], terminals: this.#terminals.infos };
  }

  async #reloadModels(): Promise<void> {
    const models = await this.backend.listModels();
    if (isDeepStrictEqual(models, this.#models)) return;
    this.#models = models;
    this.publish(ROOT, { type: ActionType.RootAgentsChanged, agents: this.#root().agents });
  }

  // Connections

  connect(client: Client): void { this.#clients.add(client); }

  disconnect(client: Client): void {
    this.#clients.delete(client);
    this.#releaseUnused();
  }

  #sessionIdOf(channel: string): string | undefined {
    const rest = channel.startsWith(SESSION_PREFIX) ? channel.slice(SESSION_PREFIX.length) : channel.startsWith(CHAT_PREFIX) ? channel.slice(CHAT_PREFIX.length) : undefined;
    return rest?.split("/", 1)[0];
  }

  #sessionOf(channel: string): Session {
    const session = this.#sessions.get(this.#sessionIdOf(channel) ?? "");
    if (!session) throw new ProtocolError(AhpErrorCodes.SessionNotFound, `The session does not exist: ${channel}`);
    return session;
  }

  /** Loads what the channel shows; afterwards its state can be read without waiting. */
  async #load(channel: string): Promise<void> {
    if (channel === ROOT || this.#watches.has(channel) || this.#terminals.has(channel)) return;
    if (this.#sessionIdOf(channel) === undefined) throw notFound(`The channel does not exist: ${channel}`);
    const session = this.#sessionOf(channel);
    clearTimeout(this.#idle.get(session));
    this.#idle.delete(session);
    await session.openForClient();
    if (channel.startsWith(`${session.uri}/changeset/`)) await session.loadChanges();
  }

  #stateOf(channel: string): Snapshot["state"] | undefined {
    if (channel === ROOT) return this.#root();
    if (this.#terminals.has(channel)) return this.#terminals.stateOf(channel);
    const watch = this.#watches.get(channel);
    return watch ? watch.state : this.#sessions.get(this.#sessionIdOf(channel) ?? "")?.stateOf(channel);
  }

  /** Reads the state and subscribes in one step, so no action falls in between. */
  #attach(client: Client, channel: string): Snapshot {
    const session = this.#sessions.get(this.#sessionIdOf(channel) ?? "");
    if (session?.chatUri === channel && ![...this.#clients].some(({ channels }) => channels.has(channel))) session.showLastPage();
    const state = this.#stateOf(channel);
    if (!state) throw notFound(`The channel does not exist: ${channel}`);
    client.channels.add(channel);
    clearTimeout(this.#idleTerminals.get(channel));
    this.#idleTerminals.delete(channel);
    return { resource: channel, state, fromSeq: this.#sequence };
  }

  async subscribe(client: Client, channel: string): Promise<() => SubscribeResult> {
    await this.#load(channel);
    return () => ({ snapshot: this.#attach(client, channel) });
  }

  async fetchTurns({ channel, cursor }: CommandMap["fetchTurns"]["params"]): Promise<CommandMap["fetchTurns"]["result"]> {
    const session = this.#sessionOf(channel);
    if (channel !== session.chatUri) throw invalidParams(`Not a chat: ${channel}`);
    await this.#load(channel);
    session.showOlder(cursor);
    return {};
  }

  unsubscribe(client: Client, channel: string): void {
    client.channels.delete(channel);
    this.#releaseUnused();
  }

  #watchedSessions(): ReadonlySet<string | undefined> {
    return new Set([...this.#clients].flatMap(({ channels }) => [...channels]).map((channel) => this.#sessionIdOf(channel)));
  }

  /** A session that was still opening when the connection broke has no backend session that could report itself again. */
  #openWatched(): void {
    const watched = this.#watchedSessions();
    for (const session of this.#sessions.values()) {
      if (watched.has(session.info.id)) void session.open().catch((cause: unknown) => console.error(`The session ${session.info.id} could not be opened again: ${messageOf(cause)}`));
    }
  }

  #releaseUnused(): void {
    const used = new Set([...this.#clients].flatMap(({ channels }) => [...channels]));
    for (const [channel, { watcher }] of this.#watches) if (!used.has(channel)) { watcher.close(); this.#watches.delete(channel); }
    for (const channel of this.#terminals.channels) {
      if (!used.has(channel) && !this.#idleTerminals.has(channel)) this.#idleTerminals.set(channel, setTimeout(() => this.#dropTerminal(channel), IDLE_CLOSE_MS).unref());
    }
    const sessions = this.#watchedSessions();
    for (const session of this.#sessions.values()) {
      if (session.draft || sessions.has(session.info.id) || this.#idle.has(session)) continue;
      const close = (): void => {
        if (session.busy) { this.#idle.set(session, setTimeout(close, IDLE_CLOSE_MS).unref()); return; }
        this.#idle.delete(session);
        session.close();
      };
      this.#idle.set(session, setTimeout(close, IDLE_CLOSE_MS).unref());
    }
  }

  async initialize(client: Client, params: InitializeParams): Promise<() => InitializeResult> {
    const version = Array.isArray(params.protocolVersions) ? negotiateProtocolVersion(params.protocolVersions) : undefined;
    if (!version) throw new ProtocolError(AhpErrorCodes.UnsupportedProtocolVersion, "No common protocol version.", { supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS] });
    client.id = params.clientId;
    client.version = version;
    const attach = await this.#attachAll(client, params.initialSubscriptions ?? []);
    return () => ({
      protocolVersion: version, serverSeq: this.#sequence, serverInfo: { name: this.backend.name, title: this.backend.title, version: this.backend.version },
      environment: { pathStyle: process.platform === "win32" ? PathStyle.Windows : PathStyle.Posix }, defaultDirectory: fileUri(homedir()),
      completionTriggerCharacters: ["/"], snapshots: attach(),
    });
  }

  /** Channels that no longer exist or cannot be loaded are left out. */
  async #attachAll(client: Client, channels: readonly string[]): Promise<() => Snapshot[]> {
    const loaded = await Promise.all(channels.map((channel) => this.#load(channel).then(() => true, () => false)));
    return () => channels.flatMap((channel, index) => loaded[index] && this.#stateOf(channel) ? [this.#attach(client, channel)] : []);
  }

  /** The protocol version comes from the first connection of this client; an unknown client has to initialize. */
  async reconnect(client: Client, params: ReconnectParams, version: string | undefined): Promise<() => ReconnectResult> {
    if (!version) throw notFound("This client is not known; initialize the connection.");
    client.id = params.clientId;
    client.version = version;
    const missed = params.lastSeenServerSeq;
    const attach = await this.#attachAll(client, params.subscriptions);
    return () => {
      const complete = missed >= this.#replayFrom && missed <= this.#sequence
        && params.subscriptions.every((channel) => (this.#sessions.get(this.#sessionIdOf(channel) ?? "")?.completeSince ?? this.#terminalChanges.get(channel) ?? 0) <= missed);
      const snapshots = attach();
      if (!complete) return { type: ReconnectResultType.Snapshot, snapshots };
      const channels = new Set(snapshots.map(({ resource }) => resource));
      return { type: ReconnectResultType.Replay, missing: params.subscriptions.filter((channel) => !channels.has(channel)),
        actions: this.#replay.filter((envelope) => envelope.serverSeq > missed && channels.has(envelope.channel) && isReadable(envelope, version)) };
    };
  }

  dispatch(client: Client, { channel, clientSeq, action }: DispatchActionParams): void {
    const session = this.#sessions.get(this.#sessionIdOf(channel) ?? "");
    const isTerminal = this.#terminals.has(channel);
    if (!session && !isTerminal && channel !== ROOT) return;
    const origin = { clientId: client.id!, clientSeq };
    const reject = (cause: unknown): void => this.publish(channel, action, origin, messageOf(cause));
    if (session) void session.dispatch(channel, action, origin).catch(reject);
    else if (isTerminal) try { this.#terminals.dispatch(channel, action, origin); } catch (cause) { reject(cause); }
    else reject(new Error(`This agent does not support ${action.type}.`));
  }

  // Commands

  async createSession(params: CommandMap["createSession"]["params"]): Promise<null> {
    const id = params.channel.startsWith(SESSION_PREFIX) ? params.channel.slice(SESSION_PREFIX.length) : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw invalidParams(`The session URI is not valid: ${params.channel}`);
    if (params.provider !== undefined && params.provider !== this.backend.name) throw new ProtocolError(AhpErrorCodes.ProviderNotFound, `This host has no agent ${params.provider}.`);
    if (this.#sessions.has(id)) throw new ProtocolError(AhpErrorCodes.SessionAlreadyExists, "The session already exists.");
    if (params.workingDirectories?.length !== 1) throw invalidParams("A session needs exactly one folder.");
    const folder = pathOf(params.workingDirectories[0]!);
    if ((await this.files.resolve({ channel: ROOT, uri: fileUri(folder) })).type !== "directory") throw invalidParams(`Not a folder: ${folder}`);
    const now = new Date().toISOString();
    const session = new Session(this, { id, folder, title: path.basename(folder), activity: "idle", unread: false, createdAt: now, modifiedAt: now },
      this.#changesOf(folder), true, params.config);
    if (this.#sessions.has(id)) throw new ProtocolError(AhpErrorCodes.SessionAlreadyExists, "The session already exists.");
    this.#sessions.set(id, session);
    void session.changes.start(id).catch(() => undefined);
    return null;
  }

  /** An unsent session is only dropped; one of the backend is deleted there. */
  async disposeSession({ channel }: CommandMap["disposeSession"]["params"]): Promise<null> {
    const session = this.#sessionOf(channel);
    if (!session.draft) await this.backend.deleteSession(session.info.id);
    this.#remove(session);
    return null;
  }

  async listSessions(): Promise<CommandMap["listSessions"]["result"]> {
    if (this.#lost) throw new Error(this.#lost);
    await this.#refresh();
    return { items: [...this.#sessions.values()].filter(({ draft }) => !draft).map(({ summary }) => summary) };
  }

  createTerminal(params: CommandMap["createTerminal"]["params"]): Promise<null> { return this.#terminals.create(params); }

  async disposeTerminal({ channel }: CommandMap["disposeTerminal"]["params"]): Promise<null> {
    this.#dropTerminal(channel);
    return null;
  }

  #dropTerminal(channel: string): void {
    clearTimeout(this.#idleTerminals.get(channel));
    this.#idleTerminals.delete(channel);
    this.#terminalChanges.delete(channel);
    this.#terminals.dispose(channel);
    for (const client of this.#clients) client.channels.delete(channel);
  }

  resolveConfig(params: CommandMap["resolveSessionConfig"]["params"]): CommandMap["resolveSessionConfig"]["result"] {
    return { schema: configSchemaOf(this.#approvalModes), values: configValuesOf(this.#approvalModes, params.config) };
  }

  async completions({ channel, text, offset }: CommandMap["completions"]["params"]): Promise<CommandMap["completions"]["result"]> {
    const typed = /^\/(\S*)$/.exec(text.slice(0, offset))?.[1];
    if (typed === undefined) return { items: [] };
    const commands = await this.backend.listCommands(this.#sessionOf(channel).info.folder);
    return { items: commands.filter(({ name }) => name.startsWith(typed)).map(({ name, description }) => ({
      insertText: `/${name} `, rangeStart: 0, rangeEnd: offset,
      attachment: { type: MessageAttachmentKind.Simple, label: `/${name}`, _meta: { command: name, description } },
    })) };
  }

  async createWatch(params: CreateResourceWatchParams): Promise<CreateResourceWatchResult> {
    const channel = `${WATCH_PREFIX}${randomUUID()}`;
    const watcher = await this.files.watch(params, (items) => this.publish(channel, { type: ActionType.ResourceWatchChanged, changes: { items } }));
    const { uri, recursive, excludes, includes } = params;
    watcher.on("error", (cause) => console.error(`Watching ${uri} failed: ${messageOf(cause)}`));
    this.#watches.set(channel, { watcher, state: { root: uri, recursive: recursive === true, ...excludes ? { excludes } : {}, ...includes ? { includes } : {} } });
    return { channel };
  }
}

export const unknownMethod = (method: string): ProtocolError => new ProtocolError(JsonRpcErrorCodes.MethodNotFound, `This agent host does not support ${method}.`);
