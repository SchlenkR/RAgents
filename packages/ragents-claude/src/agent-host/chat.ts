import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Activity, Answer, ApprovalDecision, OpenSession, Prompt, PromptAttachment, SessionEvent } from "@ragents/ahp";
import { endOf } from "../claude-process.ts";
import { SessionInUse } from "../errors.ts";
import type { ClaudeEvent, PermissionSuggestion, Question } from "../events.ts";
import { textFrom } from "../json.ts";
import { forSession, isOfferedMode } from "../permissions.ts";
import { ClaudeSession, type ClaudeOptions } from "../session.ts";
import { endHolder, sessionHolders, type SessionHolder } from "../session-holders.ts";
import { conversationVersion, readConversation } from "../stored-sessions.ts";
import { givenAnswers, shownAnswers, shownQuestions } from "./questions.ts";
import { canTakeOver, isAgreed, takeoverQuestion } from "./takeover.ts";
import { bounded, NOT_SHOWN, PLAN_TOOL, toolStarted } from "./tools.ts";

const CANCEL_TIMEOUT_MS = 15_000;
const OWN_END_TIMEOUT_MS = 10_000;
const HANDOVER_POLL_MS = 250;
const TERMINAL_END_TIMEOUT_MS = 10_000;
const FOR_SESSION = "session";
const TODO_STATUS = { pending: "pending", in_progress: "running", completed: "done" } as const;

interface Approval {
  readonly requestId: string;
  readonly suggestions: readonly PermissionSuggestion[];
}

/** A prompt that waits for the decision whether to end the Claude Code that has the session open. */
interface Takeover {
  readonly id: string;
  readonly prompt: Prompt;
  readonly holder: SessionHolder;
}

/** What the chat has to know about the editors that run Claude Code themselves. */
export interface Editors {
  /** The socket of the relay behind a process, if it runs through one. */
  readonly socketOf: (pid: number) => string | undefined;
  /** An editor got the session and may still be starting. */
  readonly isTakingOver: (claudeId: string) => boolean;
  /** The editor has started; waiting for it is over. */
  readonly tookOver: (claudeId: string) => void;
  readonly inUse: (holder: SessionHolder) => string;
}

export interface ChatOptions extends ClaudeOptions {
  /** The id under which Claude Code keeps the conversation. */
  readonly claudeId: string;
  /** Claude Code has not saved anything of it yet. */
  readonly isNew: boolean;
  readonly permissionMode?: string;
  readonly editors: Editors;
  readonly report: (event: SessionEvent) => void;
  readonly onTitle: (title: string) => void;
  readonly onActivity: (activity: Activity) => void;
  /** The conversation was cleared and goes on under another id. */
  readonly onReplaced: (claudeId: string) => void;
}

const isImage = (attachment: PromptAttachment) => attachment.kind === "data" && attachment.mediaType.startsWith("image/");

const attachmentText = (attachment: PromptAttachment): string => {
  switch (attachment.kind) {
    case "text": return `<attachment name=${JSON.stringify(attachment.name)}>\n${attachment.text}\n</attachment>`;
    case "file": return `${attachment.path}${attachment.lines ? ` (lines ${attachment.lines[0]} to ${attachment.lines[1]})` : ""}`;
    case "data":
      if (isImage(attachment)) return "";
      throw new Error(`${attachment.name} cannot be attached; only text, files of this computer and images can.`);
  }
};

/**
 * One conversation as a session of the agent host. Claude Code starts with the first prompt, not when the past is shown,
 * and only when no other process has the session open; the relay of an editor is joined instead, and a terminal can be taken over.
 */
export class ClaudeChat implements OpenSession {
  readonly #promptIds = new Map<string, string>();
  readonly #tools = new Set<string>();
  readonly #approvals = new Map<string, Approval>();
  readonly #questions = new Map<string, readonly Question[]>();
  #session: Promise<ClaudeSession> | undefined;
  #claudeId: string;
  #saved: boolean;
  #model: string | undefined;
  #permissionMode: string | undefined;
  #takeover: Takeover | undefined;
  #running = false;
  #ends: readonly (() => void)[] = [];
  #part: { readonly type: "text" | "thinking"; readonly id: string } | undefined;
  #isClosed = false;
  /** The saved state that is shown here; another one means that somebody else continued the session. */
  #version: Promise<number | undefined> = Promise.resolve(undefined);

  private constructor(private readonly options: ChatOptions) {
    this.#claudeId = options.claudeId;
    this.#saved = !options.isNew;
    this.#permissionMode = options.permissionMode;
  }

  static async open(options: ChatOptions): Promise<ClaudeChat> {
    const chat = new ClaudeChat(options);
    if (options.isNew) chat.#show([]);
    else if (!await chat.follow()) await chat.#showPast();
    return chat;
  }

  /** Shows the session live if an editor runs it through the relay; otherwise false. */
  async follow(): Promise<boolean> {
    if (this.#session || this.#takeover || this.#isClosed || !this.#saved) return false;
    const socket = this.#socketOf(await this.#holder());
    if (socket === undefined || this.#session || this.#isClosed) return false;
    return this.#use(this.#join(socket)).then(() => true, () => false);
  }

  /** Ends an idle Claude Code of this chat so that somebody else can continue the session; false while it is at work. */
  async release(): Promise<boolean> {
    const session = await this.#session?.catch(() => undefined);
    if (!session || session.isJoined) return true;
    if (session.isBusy) return false;
    await session.close();
    return true;
  }

  async sendPrompt(prompt: Prompt): Promise<void> {
    if (this.#takeover) throw new Error("First answer whether to take over the session.");
    try { await this.#deliver(prompt); } catch (cause) {
      if (!(cause instanceof SessionInUse) || !canTakeOver(cause.holder)) throw cause;
      this.#offerTakeover(prompt, cause.holder);
    }
  }

  async #deliver(prompt: Prompt): Promise<void> {
    const text = [prompt.text, ...prompt.attachments.map(attachmentText)].filter(Boolean).join("\n\n");
    const images = prompt.attachments.flatMap((attachment) => attachment.kind === "data" ? [{ mediaType: attachment.mediaType, data: attachment.data }] : []);
    if (await this.#isContested()) await this.release();
    const session = await (this.#session ?? this.#use(this.#connect(prompt)));
    await this.#chooseModel(session, prompt.model);
    this.#promptIds.set(session.send(text, images), prompt.id);
    this.#saved = true;
    this.#running = true;
    this.options.report({ type: "userMessage", id: prompt.id, text: prompt.text });
    this.#updateActivity();
  }

  async cancel(): Promise<void> {
    if (this.#takeover) { this.#declineTakeover(this.#takeover); return; }
    const session = await this.#session;
    if (!session || !this.#running) return;
    const ended = Promise.withResolvers<void>();
    this.#ends = [...this.#ends, ended.resolve];
    const deadline = setTimeout(() => ended.reject(new Error("The turn did not end in time.")), CANCEL_TIMEOUT_MS);
    try { await Promise.all([session.cancel(), ended.promise]); } finally { clearTimeout(deadline); }
  }

  async answerQuestion(id: string, answers: readonly Answer[] | "dismissed"): Promise<void> {
    if (this.#takeover?.id === id) return isAgreed(answers) ? this.#takeOver(this.#takeover, answers) : this.#declineTakeover(this.#takeover, answers);
    const session = await this.#session;
    const questions = this.#questions.get(id);
    if (!session || !questions) throw new Error("This question is no longer open.");
    if (answers === "dismissed") session.dismissQuestions(id);
    else session.answerQuestions(id, givenAnswers(questions, answers));
  }

  async decideApproval(toolId: string, { allow, choice, reason }: ApprovalDecision): Promise<void> {
    const session = await this.#session;
    const approval = this.#approvals.get(toolId);
    if (!session || !approval) throw new Error("This tool call no longer waits for a decision.");
    this.#approvals.delete(toolId);
    session.decidePermission(approval.requestId, allow
      ? { allow, suggestions: choice === FOR_SESSION ? forSession(approval.suggestions) : [] }
      : { allow, ...reason === undefined ? {} : { message: reason } });
    this.#updateActivity();
  }

  async setApprovalMode(mode: string): Promise<void> {
    await (await this.#session)?.setPermissionMode(mode);
    this.#permissionMode = mode;
  }

  close(): void { void this.stop(); }

  async stop(): Promise<void> {
    this.#isClosed = true;
    await (await this.#session?.catch(() => undefined))?.close();
  }

  #use(opening: Promise<ClaudeSession>): Promise<ClaudeSession> {
    const session = opening.catch((cause: unknown) => {
      if (this.#session === session) this.#session = undefined;
      throw cause;
    });
    this.#session = session;
    return session;
  }

  /** Another process that has the session open. */
  async #holder(): Promise<SessionHolder | undefined> {
    const holders = (await sessionHolders(this.#claudeId, this.options.environment)).filter(({ pid }) => endOf(pid) === undefined);
    return holders.find((holder) => this.#socketOf(holder) !== undefined) ?? holders[0];
  }

  #socketOf(holder: SessionHolder | undefined): string | undefined {
    return holder && this.options.editors.socketOf(holder.pid);
  }

  /** Somebody opened the session while the Claude Code of this chat was waiting. */
  async #isContested(): Promise<boolean> {
    const session = await this.#session?.catch(() => undefined);
    return session !== undefined && !session.isJoined && !session.isBusy && await this.#holder() !== undefined;
  }

  async #connect(prompt: Prompt): Promise<ClaudeSession> {
    if (!this.#saved) return this.#start(prompt.model);
    await this.#ownEnd();
    let holder = await this.#holder();
    while (this.#socketOf(holder) === undefined && this.options.editors.isTakingOver(this.#claudeId)) {
      await delay(HANDOVER_POLL_MS);
      holder = await this.#holder();
    }
    const socket = this.#socketOf(holder);
    if (socket !== undefined) return this.#join(socket, prompt);
    if (holder) throw new SessionInUse(holder, this.options.editors.inUse(holder));
    if (await this.#version !== await conversationVersion(this.#claudeId, this.options.environment)) await this.#showPast(prompt);
    return this.#start(prompt.model);
  }

  #offerTakeover(prompt: Prompt, holder: SessionHolder): void {
    const id = randomUUID();
    this.#takeover = { id, prompt, holder };
    this.options.report({ type: "questionAsked", id, questions: [takeoverQuestion(holder)] });
    this.#updateActivity();
  }

  #closeTakeover({ id }: Takeover, answers: readonly Answer[] | "dismissed"): void {
    this.#takeover = undefined;
    this.options.report({ type: "questionClosed", id, ...answers === "dismissed" ? {} : { answers } });
  }

  #declineTakeover(takeover: Takeover, answers: readonly Answer[] | "dismissed" = "dismissed"): void {
    this.#closeTakeover(takeover, answers);
    this.options.report({ type: "notice", text: "The message was not sent." });
    this.options.report({ type: "turnEnded", outcome: "cancelled" });
    this.#updateActivity();
  }

  /** Asks again if a turn has started in the terminal since the question; nobody agreed to cut that one off. */
  async #takeOver(takeover: Takeover, answers: readonly Answer[] | "dismissed"): Promise<void> {
    const { prompt, holder } = takeover;
    const { environment } = this.options;
    this.#closeTakeover(takeover, answers);
    try {
      const current = (await sessionHolders(this.#claudeId, environment)).find(({ pid }) => pid === holder.pid);
      if (current?.isBusy && !holder.isBusy) { this.#offerTakeover(prompt, current); return; }
      if (!await endHolder(this.#claudeId, holder.pid, TERMINAL_END_TIMEOUT_MS, environment))
        throw new SessionInUse(holder, `Claude Code in the terminal, process ${holder.pid}, did not end, so the message was not sent. Close it there and send the message again.`);
      await this.sendPrompt(prompt);
    } catch (cause) {
      this.options.report({ type: "turnEnded", outcome: "failed", error: cause instanceof Error ? cause.message : String(cause) });
      this.#updateActivity();
    }
  }

  /** The Claude Code of an earlier view of this session may still be ending. */
  async #ownEnd(): Promise<void> {
    const ends = (await sessionHolders(this.#claudeId, this.options.environment)).flatMap(({ pid }) => endOf(pid) ?? []);
    await Promise.race([Promise.all(ends), delay(OWN_END_TIMEOUT_MS, undefined, { ref: false })]);
  }

  async #join(socket: string, prompt?: Prompt): Promise<ClaudeSession> {
    const early: ClaudeEvent[] = [];
    let shown = false;
    const { environment } = this.options;
    const session = await ClaudeSession.join({
      id: this.#claudeId,
      socket,
      ...environment === undefined ? {} : { environment },
      onEvent: (event) => { if (shown) this.#take(event); else early.push(event); },
    });
    this.options.editors.tookOver(this.#claudeId);
    this.#model = undefined;
    this.#permissionMode = session.capabilities.permissionMode;
    this.#show(early, prompt);
    shown = true;
    return session;
  }

  async #showPast(prompt?: Prompt): Promise<void> {
    const { environment } = this.options;
    this.#version = conversationVersion(this.#claudeId, environment);
    await this.#version;
    this.#show(await readConversation(this.#claudeId, environment), prompt);
  }

  /** Reports the whole conversation; a prompt that is on its way stays visible after it. */
  #show(events: readonly ClaudeEvent[], prompt?: Prompt): void {
    const { report } = this.options;
    this.#tools.clear();
    this.#approvals.clear();
    this.#questions.clear();
    this.#part = undefined;
    this.#running = false;
    report({ type: "reset" });
    this.#reportSettings();
    for (const event of events) this.#take(event);
    report({ type: "ready" });
    if (prompt) report({ type: "userMessage", id: prompt.id, text: prompt.text });
  }

  /** An editor's model stays until another one is chosen here; the first prompt only tells what is selected. */
  async #chooseModel(session: ClaudeSession, model: string | undefined): Promise<void> {
    if (model === undefined || model === this.#model) return;
    const isFirst = session.isJoined && this.#model === undefined;
    if (!isFirst) await session.setModel(model);
    this.#model = model;
    if (!isFirst) this.#reportSettings();
  }

  async #start(model: string | undefined): Promise<ClaudeSession> {
    const { folder, claudePath, environment } = this.options;
    const session = await ClaudeSession.open({
      folder,
      ...claudePath === undefined ? {} : { claudePath },
      ...environment === undefined ? {} : { environment },
      ...this.#saved ? { resume: this.#claudeId } : { id: this.#claudeId },
      ...model === undefined ? {} : { model },
      ...this.#permissionMode === undefined ? {} : { permissionMode: this.#permissionMode },
      onEvent: (event) => this.#take(event),
    });
    this.#model = model;
    this.#permissionMode = session.capabilities.permissionMode;
    this.#reportSettings();
    return session;
  }

  #reportSettings(): void {
    this.options.report({
      type: "settings",
      ...this.#model === undefined ? {} : { model: this.#model },
      ...this.#permissionMode === undefined ? {} : { approvalMode: this.#permissionMode },
    });
  }

  #updateActivity(): void {
    this.options.onActivity(this.#takeover || this.#approvals.size + this.#questions.size > 0 ? "waiting" : this.#running ? "running" : "idle");
  }

  #take(event: ClaudeEvent): void {
    if (event.type !== "text" && event.type !== "thinking") this.#part = undefined;
    switch (event.type) {
      case "text":
      case "thinking": if (event.parentToolCallId === undefined) this.#stream(event.type, event.partId, event.text); return;
      case "toolInput": if (event.parentToolCallId === undefined && !NOT_SHOWN.has(event.name)) this.#showTool(event.toolCallId, event.name, event.input); return;
      case "toolResult":
        if (this.#tools.delete(event.toolCallId)) this.options.report({ type: "toolEnded", id: event.toolCallId, ok: !event.isError, output: bounded(event.text) });
        return;
      default: this.#takeStep(event);
    }
  }

  #takeStep(event: ClaudeEvent): void {
    const { report } = this.options;
    switch (event.type) {
      case "title": this.options.onTitle(event.title); return;
      case "sessionReplaced":
        this.#claudeId = event.sessionId;
        this.options.onReplaced(event.sessionId);
        report({ type: "notice", text: "The conversation was cleared; Claude Code no longer knows what is above." });
        return;
      case "permissionModeChanged": this.#permissionMode = event.mode; this.#reportSettings(); return;
      case "turnStarted": this.#running = true; report({ type: "turnStarted", at: event.at }); break;
      case "userMessage": {
        const id = this.#promptIds.get(event.id) ?? event.id;
        report({ type: "userMessage", id, text: event.text, at: event.at });
        report({ type: "messageTaken", id });
        return;
      }
      case "todoList": report({ type: "todo", items: event.items.map(({ text, status }) => ({ text, status: TODO_STATUS[status] })) }); return;
      case "questionAsked": this.#questions.set(event.requestId, event.questions); report({ type: "questionAsked", id: event.requestId, questions: shownQuestions(event.questions) }); break;
      case "questionClosed": {
        const questions = this.#questions.get(event.requestId) ?? [];
        this.#questions.delete(event.requestId);
        report({ type: "questionClosed", id: event.requestId, ...event.answers ? { answers: shownAnswers(questions, event.answers) } : {} });
        break;
      }
      case "permissionAsked": this.#askApproval(event); break;
      case "permissionClosed": this.#closeApproval(event.requestId, event.allowed); break;
      case "turnEnded": this.#endTurn(event); break;
      case "closed":
        this.#session = undefined;
        // A mode that cannot be chosen here ends with the editor; the user's settings decide again.
        if (this.#permissionMode !== undefined && !isOfferedMode(this.#permissionMode)) this.#permissionMode = this.options.permissionMode;
        this.#version = conversationVersion(this.#claudeId, this.options.environment);
        return;
      default: return;
    }
    this.#updateActivity();
  }

  #stream(type: "text" | "thinking", id: string, text: string): void {
    const separator = this.#part?.type === type && this.#part.id !== id ? "\n\n" : "";
    this.#part = { type, id };
    this.options.report({ type: type === "text" ? "text" : "reasoning", text: `${separator}${text}` });
  }

  #showTool(id: string, name: string, input: Readonly<Record<string, unknown>>): void {
    if (this.#tools.has(id)) return;
    this.#tools.add(id);
    const plan = name === PLAN_TOOL ? textFrom(input.plan) : undefined;
    if (plan !== undefined) this.options.report({ type: "text", text: plan });
    this.options.report(toolStarted(id, name, plan === undefined ? input : {}, this.options.folder));
  }

  #askApproval(event: Extract<ClaudeEvent, { type: "permissionAsked" }>): void {
    const { toolCallId, requestId, suggestions } = event;
    this.#showTool(toolCallId, event.toolName, event.input);
    this.#approvals.set(toolCallId, { requestId, suggestions });
    const text = event.title ?? event.reason;
    this.options.report({
      type: "approvalRequested",
      toolId: toolCallId,
      ...text === undefined ? {} : { text },
      choices: [
        { id: "once", title: "Allow", allows: true },
        ...suggestions.length > 0 ? [{ id: FOR_SESSION, title: "Allow for this session", allows: true }] : [],
        { id: "deny", title: "Deny", allows: false },
      ],
    });
  }

  #closeApproval(requestId: string, allowed: boolean): void {
    const [toolId] = [...this.#approvals].find(([, approval]) => approval.requestId === requestId) ?? [];
    if (toolId === undefined) return;
    this.#approvals.delete(toolId);
    this.options.report({ type: "approvalClosed", toolId, allowed });
  }

  #endTurn(event: Extract<ClaudeEvent, { type: "turnEnded" }>): void {
    this.#running = false;
    this.#tools.clear();
    this.options.report(event.outcome === "failed" ? { type: "turnEnded", outcome: event.outcome, error: event.error.message } : { type: "turnEnded", outcome: event.outcome });
    const ends = this.#ends;
    this.#ends = [];
    for (const resolve of ends) resolve();
  }
}
