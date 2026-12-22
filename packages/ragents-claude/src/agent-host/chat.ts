import type { Activity, Answer, ApprovalDecision, OpenSession, Prompt, PromptAttachment, SessionEvent } from "@ragents/ahp";
import type { ClaudeEvent, PermissionSuggestion, Question } from "../events.ts";
import { textFrom } from "../json.ts";
import { forSession } from "../permissions.ts";
import { ClaudeSession, type ClaudeOptions } from "../session.ts";
import { givenAnswers, shownAnswers, shownQuestions } from "./questions.ts";
import { bounded, NOT_SHOWN, PLAN_TOOL, toolStarted } from "./tools.ts";

const CANCEL_TIMEOUT_MS = 15_000;
const FOR_SESSION = "session";
const TODO_STATUS = { pending: "pending", in_progress: "running", completed: "done" } as const;

interface Approval {
  readonly requestId: string;
  readonly suggestions: readonly PermissionSuggestion[];
}

export interface ChatOptions extends ClaudeOptions {
  /** The id under which Claude Code keeps the conversation. */
  readonly claudeId: string;
  readonly past: readonly ClaudeEvent[];
  readonly permissionMode?: string;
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

/** One conversation as a session of the agent host; Claude Code starts with the first prompt, not when the past is shown. */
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
  #running = false;
  #ends: readonly (() => void)[] = [];
  #part: { readonly type: "text" | "thinking"; readonly id: string } | undefined;

  constructor(private readonly options: ChatOptions) {
    this.#claudeId = options.claudeId;
    this.#saved = options.past.length > 0;
    this.#permissionMode = options.permissionMode;
    options.report({ type: "reset" });
    this.#reportSettings();
    for (const event of options.past) this.#take(event);
    options.report({ type: "ready" });
  }

  async sendPrompt(prompt: Prompt): Promise<void> {
    const text = [prompt.text, ...prompt.attachments.map(attachmentText)].filter(Boolean).join("\n\n");
    const images = prompt.attachments.flatMap((attachment) => attachment.kind === "data" ? [{ mediaType: attachment.mediaType, data: attachment.data }] : []);
    const session = await this.#started(prompt.model);
    if (prompt.model !== undefined && prompt.model !== this.#model) {
      await session.setModel(prompt.model);
      this.#model = prompt.model;
      this.#reportSettings();
    }
    this.#promptIds.set(session.send(text, images), prompt.id);
    this.#saved = true;
    this.#running = true;
    this.options.report({ type: "userMessage", id: prompt.id, text: prompt.text });
    this.#updateActivity();
  }

  async cancel(): Promise<void> {
    const session = await this.#session;
    if (!session || !this.#running) return;
    const ended = Promise.withResolvers<void>();
    this.#ends = [...this.#ends, ended.resolve];
    const deadline = setTimeout(() => ended.reject(new Error("The turn did not end in time.")), CANCEL_TIMEOUT_MS);
    try { await Promise.all([session.cancel(), ended.promise]); } finally { clearTimeout(deadline); }
  }

  async answerQuestion(id: string, answers: readonly Answer[] | "dismissed"): Promise<void> {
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
    await (await this.#session?.catch(() => undefined))?.close();
  }

  #started(model: string | undefined): Promise<ClaudeSession> {
    this.#session ??= this.#start(model).catch((cause: unknown) => { this.#session = undefined; throw cause; });
    return this.#session;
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
    this.options.onActivity(this.#approvals.size + this.#questions.size > 0 ? "waiting" : this.#running ? "running" : "idle");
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
      case "closed": this.#session = undefined; return;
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
