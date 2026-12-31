import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ActionType, changesetReducer, ChangesetStatus, ChatInputResponseKind, ConfirmationOptionKind, PendingMessageKind, ResponsePartKind, SessionInputRequestKind,
  SessionLifecycle, sessionReducer, SessionStatus, ToolCallStatus, type ActionOrigin, type ChangesetAction, type ChangesetFile, type ChangesetState,
  type ChatAction, type ChatState, type ChatSummary, type Message, type SessionAction, type SessionConfigSchema, type SessionInputRequest,
  type SessionState, type SessionSummary, type StateAction } from "@microsoft/agent-host-protocol";
import type { Activity, AgentBackend, Choice, OpenSession, SessionEvent, SessionInfo } from "./backend.ts";
import { Conversation } from "./conversation.ts";
import { invalidParams, messageOf } from "./error.ts";
import { fileUri, type Files } from "./files.ts";
import type { ChangedFile, Changes, FolderChanges } from "./folder-changes.ts";
import { pageStart } from "./pages.ts";
import { promptOf } from "./prompt.ts";

export const SESSION_PREFIX = "ahp-session:/";
export const CHAT_PREFIX = "ahp-chat:/";
const COMMON_MODES: ReadonlySet<string> = new Set(["manual", "assisted", "allow-all"]);
/** VS Code has a picker for the common modes and another one for an agent's own; each reads its own setting. */
const approvalKey = (modes: readonly Choice[]): string => modes.every(({ id }) => COMMON_MODES.has(id)) ? "approvalMode" : "permissionMode";
const CHANGES_DELAY_MS = 300;
const STATUS: Readonly<Record<Activity, SessionStatus>> = { running: SessionStatus.InProgress, waiting: SessionStatus.InputNeeded, idle: SessionStatus.Idle, failed: SessionStatus.Error };
const CHANGESETS = {
  session: { label: "Session Changes", description: "Since the session started, or since it was first opened here", changeKind: "session" },
  uncommitted: { label: "Uncommitted Changes", description: "Compared with the last commit", changeKind: "uncommitted" },
} as const;

type ChangesetKind = keyof typeof CHANGESETS;

export interface SessionHost {
  readonly backend: AgentBackend;
  readonly files: Files;
  readonly approvalModes: readonly Choice[];
  readonly sequence: number;
  /** Why the backend cannot be reached at the moment. */
  readonly lost: string | undefined;
  publish(channel: string, action: StateAction, origin?: ActionOrigin): void;
  summaryChanged(session: Session): void;
  /** The first prompt turned the draft into a session of the backend. */
  created(session: Session): void;
}

export const configSchemaOf = (modes: readonly Choice[]): SessionConfigSchema => ({ type: "object", properties: modes.length === 0 ? {} : { [approvalKey(modes)]: {
  type: "string", title: "Approvals", enum: modes.map(({ id }) => id), enumLabels: modes.map(({ title }) => title),
  enumDescriptions: modes.map(({ description }) => description ?? ""), default: modes[0]!.id, sessionMutable: true,
} } });

export const configValuesOf = (modes: readonly Choice[], given: Record<string, unknown> | undefined): Record<string, unknown> => {
  if (modes.length === 0) return {};
  const key = approvalKey(modes);
  const mode = given?.[key];
  return { [key]: modes.some(({ id }) => id === mode) ? mode : modes[0]!.id };
};

/** JSON drops undefined, so a removed text is sent as an empty one. */
export const changedKeys = <T extends object>(before: T, after: T): Partial<T> => Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter((key) => !isDeepStrictEqual(before[key as keyof T], after[key as keyof T])).map((key) => [key, after[key as keyof T] ?? ""])) as Partial<T>;

/** One session with its single chat: applies client actions, runs them against the backend and publishes what changes. */
export class Session {
  readonly uri: string;
  readonly chatUri: string;
  #state: SessionState;
  #conversation: Conversation;
  /** The first completed turn that every subscriber of the chat knows; earlier ones are sent on request. */
  #shownFrom = 0;
  #replay: Conversation | undefined;
  #handle: OpenSession | undefined;
  #opening: Promise<void> | undefined;
  #queue: Promise<void> = Promise.resolve();
  #summary: SessionSummary;
  #changesets: Partial<Record<ChangesetKind, ChangesetState>> = {};
  #changesTimer: NodeJS.Timeout | undefined;
  /** Earlier actions of this session's channels are not in the replay buffer. */
  completeSince: number;

  constructor(readonly host: SessionHost, public info: SessionInfo, readonly changes: FolderChanges, public draft: boolean, config?: Record<string, unknown>) {
    this.uri = `${SESSION_PREFIX}${info.id}`;
    this.chatUri = `${CHAT_PREFIX}${info.id}`;
    this.completeSince = host.sequence;
    this.#conversation = this.#newConversation((action) => this.#publishChat(action));
    this.#state = {
      provider: host.backend.name, title: info.title, status: SessionStatus.Idle, workingDirectories: [fileUri(info.folder)], lifecycle: SessionLifecycle.Ready,
      activeClients: [], chats: [], defaultChat: this.chatUri, changesets: [{ ...CHANGESETS.session, uriTemplate: this.#changesetUri("session") }],
      config: { schema: configSchemaOf(host.approvalModes), values: configValuesOf(host.approvalModes, config) },
    };
    this.#summary = this.#currentSummary();
    this.#state = { ...this.#state, chats: [this.#chatSummary()] };
  }

  /** The protocol cannot rename a chat, so a new one leaves its title to the session. */
  get #chatTitle(): string { return this.draft ? "" : this.info.title; }
  get #approvalKey(): string { return approvalKey(this.host.approvalModes); }
  get summary(): SessionSummary { return this.#summary; }
  get #current(): SessionState { return { ...this.#state, title: this.info.title, status: this.#summary.status, activity: this.#summary.activity, chats: [this.#chatSummary()] }; }
  /** Closing it now would lose a turn's live events or messages that wait here. */
  get busy(): boolean { return this.draft || this.#conversation.state.activeTurn !== undefined || (this.#conversation.state.queuedMessages?.length ?? 0) > 0; }

  /** VS Code shows the changes of the session only when the chat has a list of its own, even an empty one. */
  #newConversation(onAction: (action: ChatAction) => void, replaying = false): Conversation {
    return new Conversation({
      resource: this.chatUri, title: this.#chatTitle, status: SessionStatus.Idle | (this.info.unread ? 0 : SessionStatus.IsRead), modifiedAt: this.info.modifiedAt, turns: [], changesets: [],
    }, onAction, (messageId, index, attachment) => this.host.files.provide(
      `ahp-content:/attachment/${this.info.id}/${messageId}/${index}/${encodeURIComponent(attachment.name)}`, attachment.read), replaying);
  }

  #publishChat(action: ChatAction, origin?: ActionOrigin): void {
    if (action.type === ActionType.ChatTruncated) this.#showEnd();
    this.host.publish(this.chatUri, action, origin);
    this.#sync();
  }

  get #olderTurns(): Pick<ChatState, "turnsNextCursor"> {
    return this.#shownFrom > 0 ? { turnsNextCursor: this.#conversation.state.turns[this.#shownFrom]!.id } : {};
  }

  #showFrom(start: number): void {
    const turns = this.#conversation.state.turns.slice(start, this.#shownFrom);
    this.#shownFrom = start;
    this.host.publish(this.chatUri, { type: ActionType.ChatTurnsLoaded, turns, ...this.#olderTurns });
  }

  /** A client can cut the chat only after a turn it knows. */
  #showEnd(): void {
    const { length } = this.#conversation.state.turns;
    if (length === 0) this.#shownFrom = 0;
    else if (length <= this.#shownFrom) this.#showFrom(pageStart(this.#conversation.state.turns, length));
  }

  /** Limits the chat to its last page, because VS Code builds all turns it gets at once. */
  showLastPage(): void {
    const { turns } = this.#conversation.state;
    this.#shownFrom = pageStart(turns, turns.length);
  }

  /** Publishes the page before the cursor, unless an earlier request already did. */
  showOlder(cursor: string | undefined): void {
    const { turns } = this.#conversation.state;
    const before = cursor === undefined ? this.#shownFrom : turns.findIndex(({ id }) => id === cursor);
    if (before < 0) throw invalidParams("The chat has no such older turns.");
    if (before <= this.#shownFrom) this.#showFrom(pageStart(turns, before));
  }

  #publishSession(action: SessionAction, origin?: ActionOrigin): void {
    this.#state = sessionReducer(this.#state, action);
    this.host.publish(this.uri, action, origin);
  }

  #status(): SessionStatus {
    const { status } = this.#conversation.state;
    return this.#handle || this.#conversation.state.activeTurn || this.draft ? status : STATUS[this.info.activity] | (this.info.unread ? 0 : SessionStatus.IsRead);
  }

  #chatSummary(): ChatSummary {
    const { status, activity, changes } = this.#summary;
    return { resource: this.chatUri, title: this.info.title, status, modifiedAt: this.info.modifiedAt, ...activity ? { activity } : {}, ...changes ? { changes } : {} };
  }

  #currentSummary(): SessionSummary {
    const { info } = this;
    const { activity } = this.#conversation.state;
    const status = this.#status();
    const files = this.#changesets.session?.files;
    const total = (side: "added" | "removed"): number => files!.reduce((sum, { edit }) => sum + (edit.diff?.[side] ?? 0), 0);
    return {
      resource: this.uri, provider: this.host.backend.name, title: info.title, status, createdAt: info.createdAt, modifiedAt: info.modifiedAt,
      workingDirectories: [fileUri(info.folder)], defaultChat: this.chatUri, chats: [{ resource: this.chatUri, title: info.title, status }],
      ...activity ? { activity } : {}, ...files ? { changes: { files: files.length, additions: total("added"), deletions: total("removed") } } : {},
    };
  }

  /** Brings the list entry, the chat entry and the open requests of the session in line with the chat. */
  #sync(): void {
    const [chatBefore] = this.#state.chats;
    const before = this.#summary;
    this.#summary = this.#currentSummary();
    this.#syncRequests();
    if (isDeepStrictEqual(before, this.#summary)) return;
    this.#publishSession({ type: ActionType.SessionChatUpdated, chat: this.chatUri, changes: changedKeys(chatBefore!, this.#chatSummary()) });
    if (before.title !== this.#summary.title) this.#publishSession({ type: ActionType.SessionTitleChanged, title: this.#summary.title });
    if (before.activity !== this.#summary.activity) this.#publishSession({ type: ActionType.SessionActivityChanged, activity: this.#summary.activity });
    this.host.summaryChanged(this);
  }

  #syncRequests(): void {
    const { activeTurn } = this.#conversation.state;
    const requests = (activeTurn?.responseParts ?? []).flatMap((part): SessionInputRequest[] => {
      if (part.kind === ResponsePartKind.InputRequest && part.response === undefined) return [{ kind: SessionInputRequestKind.ChatInput, id: part.request.id, chat: this.chatUri, request: part.request }];
      return part.kind === ResponsePartKind.ToolCall && part.toolCall.status === ToolCallStatus.PendingConfirmation
        ? [{ kind: SessionInputRequestKind.ToolConfirmation, id: part.toolCall.toolCallId, chat: this.chatUri, turnId: activeTurn!.id, toolCall: part.toolCall }] : [];
    });
    const known = this.#state.inputNeeded ?? [];
    for (const { id } of known) if (!requests.some((request) => request.id === id)) this.#publishSession({ type: ActionType.SessionInputNeededRemoved, id });
    for (const request of requests) {
      if (!isDeepStrictEqual(known.find(({ id }) => id === request.id), request)) this.#publishSession({ type: ActionType.SessionInputNeededSet, request });
    }
  }

  update(info: SessionInfo): void {
    if (isDeepStrictEqual(info, this.info)) return;
    this.info = info;
    if (this.#handle && info.activity !== "running" && !this.#conversation.state.activeTurn) this.#setRead(!info.unread);
    this.#sync();
  }

  #setRead(isRead: boolean): void {
    if (((this.#conversation.state.status & SessionStatus.IsRead) !== 0) === isRead) return;
    this.#conversation.apply({ type: ActionType.ChatIsReadChanged, isRead });
    this.#publishSession({ type: ActionType.SessionIsReadChanged, isRead });
  }

  get isOpen(): boolean { return this.#handle !== undefined; }

  /** Loads the conversation of an existing session; a draft has none yet. */
  open(): Promise<void> {
    if (this.draft) return Promise.resolve();
    return this.#opening ??= this.#open().catch((cause: unknown) => { this.#opening = undefined; throw cause; });
  }

  /** Opens for a client's request, which fails at once while the backend cannot be reached. */
  async openForClient(): Promise<void> {
    if (!this.draft && !this.#opening && this.host.lost) throw new Error(this.host.lost);
    await this.open();
  }

  async #open(): Promise<void> {
    this.#handle = await this.host.backend.openSession(this.info.id, (event) => this.#report(event));
    this.completeSince = this.host.sequence;
    void this.changes.start(this.info.id).catch(() => undefined).then(() => this.#readChanges());
    this.#sync();
  }

  close(): void {
    clearTimeout(this.#changesTimer);
    this.#handle?.close();
    this.#handle = undefined;
    this.#opening = undefined;
    this.#replay = undefined;
    this.#conversation = this.#newConversation((action) => this.#publishChat(action));
    this.#shownFrom = 0;
  }

  connectionLost(reason: string): void {
    const { activeTurn } = this.#conversation.state;
    if (activeTurn) this.#conversation.fail(activeTurn.id, reason);
    this.#conversation.setTrouble(reason);
  }

  #report(event: SessionEvent): void {
    if (event.type === "reset") { this.#replay = this.#newConversation(() => undefined, true); return; }
    if (event.type === "ready") {
      if (this.#replay) this.#conversation.adopt(this.#replay);
      this.#replay = undefined;
      this.#sync();
      return;
    }
    if (event.type === "settings" && event.approvalMode && event.approvalMode !== this.#state.config?.values[this.#approvalKey]) {
      this.#publishSession({ type: ActionType.SessionConfigChanged, config: { [this.#approvalKey]: event.approvalMode } });
    }
    (this.#replay ?? this.#conversation).handle(event);
    if (this.#replay) return;
    if (event.type === "toolEnded" || event.type === "turnEnded") this.#scheduleChanges();
    if (event.type === "turnEnded" && event.outcome === "completed") this.#sendQueued();
  }

  #serial(work: () => Promise<void>): Promise<void> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /** Applies a client's action or rejects with the reason a client shows. */
  async dispatch(channel: string, action: StateAction, origin: ActionOrigin): Promise<void> {
    await this.openForClient();
    const publish = (accepted: ChatAction): void => this.#publishChat(accepted, origin);
    const { state } = this.#conversation;
    switch (action.type) {
      case ActionType.ChatTurnStarted:
        if (state.activeTurn) throw new Error("A turn is already running.");
        if (Number.isNaN(Date.parse(action.startedAt))) throw new Error("The start time is not valid.");
        this.#prompt(action.turnId, action.message, action.startedAt, publish, action.queuedMessageId);
        return;
      case ActionType.ChatTurnCancelled: {
        if (state.activeTurn?.id !== action.turnId) throw new Error("This turn is not running.");
        await this.#serial(async () => { await this.#handle?.cancel(); });
        this.#conversation.apply(action, publish);
        return;
      }
      case ActionType.ChatPendingMessageSet: {
        if (this.#conversation.isAccepted(action.id)) throw new Error("The agent has already received this message.");
        this.#conversation.apply(action, publish);
        if (!state.activeTurn) this.#sendQueued();
        else if (action.kind === PendingMessageKind.Steering) this.#steer(action.id, action.message);
        return;
      }
      case ActionType.ChatPendingMessageRemoved:
        if (this.#conversation.isAccepted(action.id)) throw new Error("The agent has already received this message.");
        if (!state.queuedMessages?.some(({ id }) => id === action.id)) throw new Error("This message is not waiting.");
        this.#conversation.apply(action, publish);
        return;
      case ActionType.ChatInputCompleted: {
        if (!this.#conversation.isAsked(action.requestId)) throw new Error("This question is no longer open.");
        const answers = action.response === ChatInputResponseKind.Accept ? this.#conversation.answersFrom(action.requestId, action.answers) : "dismissed";
        if (typeof answers === "string" && answers !== "dismissed") throw new Error(answers);
        await this.#serial(() => this.#opened().answerQuestion(action.requestId, answers as Exclude<typeof answers, string> | "dismissed"));
        this.#conversation.apply(action, publish);
        return;
      }
      case ActionType.ChatInputAnswerChanged:
        if (!this.#conversation.isAsked(action.requestId)) throw new Error("This question is no longer open.");
        this.#conversation.apply(action, publish);
        return;
      case ActionType.ChatToolCallConfirmed: {
        const tool = this.#conversation.tool(action.toolCallId);
        if (tool?.status !== ToolCallStatus.PendingConfirmation) throw new Error("This tool call does not wait for a decision.");
        const choice = tool.options?.find(({ id }) => id === action.selectedOptionId);
        if (choice && (choice.kind === ConfirmationOptionKind.Approve) !== action.approved) throw new Error("The choice contradicts the decision.");
        if (action.approved && action.editedToolInput !== undefined) throw new Error("The input of this tool call cannot be edited.");
        const message = action.approved ? undefined : action.reasonMessage ?? action.userSuggestion?.text;
        const reason = typeof message === "object" ? message.markdown : message;
        await this.#serial(() => this.#opened().decideApproval(action.toolCallId, { allow: action.approved, ...choice ? { choice: choice.id } : {}, ...reason ? { reason } : {} }));
        this.#conversation.apply(action, publish);
        return;
      }
      case ActionType.ChatQueuedMessagesReordered:
      case ActionType.ChatDraftChanged:
        this.#conversation.apply(action, publish);
        return;
      case ActionType.ChatIsReadChanged:
      case ActionType.SessionIsReadChanged:
        if (!action.isRead) throw new Error("A session cannot be marked as unread.");
        if (!this.draft) await this.host.backend.markRead(this.info.id);
        if (action.type === ActionType.ChatIsReadChanged) {
          this.#conversation.apply(action, publish);
          this.#publishSession({ type: ActionType.SessionIsReadChanged, isRead: true });
        } else {
          this.#publishSession(action, origin);
          this.#conversation.apply({ type: ActionType.ChatIsReadChanged, isRead: true });
        }
        return;
      case ActionType.SessionActiveClientSet:
      case ActionType.SessionActiveClientRemoved:
        this.#publishSession(action, origin);
        return;
      case ActionType.SessionConfigChanged: {
        // VS Code adds settings of its own that no agent announced.
        const config = Object.fromEntries(Object.entries(action.config).filter(([key]) => key in this.#state.config!.schema.properties));
        const mode = config[this.#approvalKey];
        if (mode === undefined) { this.#publishSession({ ...action, config }, origin); return; }
        if (!this.host.approvalModes.some(({ id }) => id === mode)) throw new Error(`This agent has no approval mode ${String(mode)}.`);
        if (!this.draft) await this.#serial(() => this.#opened().setApprovalMode(mode as string));
        this.#publishSession({ ...action, config }, origin);
        return;
      }
      default: throw new Error(`This agent does not support ${action.type} on ${channel}.`);
    }
  }

  #opened(): OpenSession {
    if (!this.#handle) throw new Error("The session is not open.");
    return this.#handle;
  }

  #prompt(turnId: string, message: Message, startedAt: string, publish: (action: ChatAction) => void, queuedMessageId?: string): void {
    this.#conversation.startPrompt(turnId, message, startedAt, publish, queuedMessageId);
    void this.#serial(() => this.#send(turnId, message)).catch((cause: unknown) => this.#conversation.fail(turnId, messageOf(cause)));
  }

  async #send(id: string, message: Message): Promise<void> {
    const prompt = await promptOf(id, message, this.host.files);
    if (this.draft) {
      await this.changes.start(this.info.id).catch(() => undefined);
      const { [this.#approvalKey]: approvalMode } = this.#state.config!.values as Record<string, string | undefined>;
      await this.host.backend.createSession({ id: this.info.id, folder: this.info.folder, ...approvalMode ? { approvalMode } : {} });
      this.draft = false;
      this.host.created(this);
    }
    await this.open();
    await this.#opened().sendPrompt(prompt);
  }

  #steer(id: string, message: Message): void {
    void this.#serial(async () => {
      if (!this.#conversation.state.queuedMessages?.some((waiting) => waiting.id === id)) return;
      this.#conversation.accept(id);
      await this.#send(id, message);
    }).catch((cause: unknown) => {
      this.#conversation.handle({ type: "notice", text: `The message was not sent: ${messageOf(cause)}` });
      this.#conversation.dropWaiting(id);
    });
  }

  /** A queued message starts the next turn, but not after a cancelled or failed one. */
  #sendQueued(): void {
    const { state, nextQueued } = this.#conversation;
    if (state.activeTurn || !nextQueued) return;
    this.#prompt(randomUUID(), nextQueued.message, new Date().toISOString(), (action) => this.#publishChat(action), nextQueued.id);
  }

  #changesetUri(kind: ChangesetKind): string { return `${this.uri}/changeset/${kind}`; }

  stateOf(channel: string): SessionState | ChatState | ChangesetState | undefined {
    if (channel === this.uri) return this.#current;
    if (channel === this.chatUri) {
      const { state } = this.#conversation;
      return { ...state, title: this.#chatTitle, turns: state.turns.slice(this.#shownFrom), ...this.#olderTurns };
    }
    return (Object.keys(CHANGESETS) as ChangesetKind[]).filter((kind) => channel === this.#changesetUri(kind)).map((kind) => this.#changesets[kind])[0];
  }

  async loadChanges(): Promise<void> { if (!this.#changesets.session) await this.#readChanges(); }

  #scheduleChanges(): void {
    this.#changesTimer ??= setTimeout(() => { this.#changesTimer = undefined; void this.#readChanges(); }, CHANGES_DELAY_MS).unref();
  }

  #readChanges(): Promise<void> {
    return this.changes.read(this.info.id).then((changes) => this.#setChanges(changes), (cause: unknown) => this.#failChanges(messageOf(cause)));
  }

  #setChanges(changes: Changes): void {
    for (const kind of Object.keys(CHANGESETS) as ChangesetKind[]) {
      const files = changes[kind]?.map((file) => this.#changesetFile(file));
      if (!files) continue;
      const known = this.#changesets[kind];
      if (!known) this.#changesets = { ...this.#changesets, [kind]: { status: ChangesetStatus.Ready, files } };
      else if (!isDeepStrictEqual(known.files, files)) this.#publishChanges(kind, { type: ActionType.ChangesetContentChanged, files });
      if (known && known.status !== ChangesetStatus.Ready) this.#publishChanges(kind, { type: ActionType.ChangesetStatusChanged, status: ChangesetStatus.Ready });
    }
    const changesets = (Object.keys(CHANGESETS) as ChangesetKind[]).filter((kind) => changes[kind])
      .map((kind) => ({ ...CHANGESETS[kind], uriTemplate: this.#changesetUri(kind) }));
    if (!isDeepStrictEqual(changesets, this.#state.changesets)) this.#publishSession({ type: ActionType.SessionChangesetsChanged, changesets });
    this.#sync();
  }

  #failChanges(message: string): void {
    const error = { errorType: "changes", message };
    if (!this.#changesets.session) this.#changesets = { session: { status: ChangesetStatus.Error, error, files: [] } };
    else this.#publishChanges("session", { type: ActionType.ChangesetStatusChanged, status: ChangesetStatus.Error, error });
  }

  #publishChanges(kind: ChangesetKind, action: ChangesetAction): void {
    this.#changesets = { ...this.#changesets, [kind]: changesetReducer(this.#changesets[kind]!, action) };
    this.host.publish(this.#changesetUri(kind), action);
  }

  #changesetFile(file: ChangedFile): ChangesetFile {
    const uri = fileUri(`${this.info.folder}/${file.path}`);
    const side = (blob: string) => ({ uri, content: { uri: this.host.files.provide(
      `ahp-content:/blob/${blob}/${file.path.split("/").map(encodeURIComponent).join("/")}`, () => this.changes.content(blob)) } });
    return { id: file.path, edit: {
      ...file.before ? { before: side(file.before) } : {}, ...file.after ? { after: side(file.after) } : {},
      ...file.added === undefined ? {} : { diff: { added: file.added, removed: file.removed! } },
    } };
  }
}
