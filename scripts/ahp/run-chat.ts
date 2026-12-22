import path from "node:path";
import type { Answer, MessageAttachment, OpenSession, Prompt, PromptAttachment, SessionEvent, ToolKind } from "@ragents/ahp";
import { RpcError } from "@ragents/rpc-client";
import { coreContracts } from "../../apps/server/src/api/contracts.ts";
import type { RunChatEvent } from "../../apps/server/src/chat-context.ts";
import { modelStartOptionId } from "../../apps/server/src/plugin-support/start-options-contract.ts";
import type { RunView } from "../../packages/ragents/src/domain/model.ts";
import { runContracts } from "../../packages/ragents/src/http/contracts.ts";
import { RPC_ERROR_CODES } from "../../packages/ragents/src/rpc/protocol.ts";
import { TODO_PLUGIN_ID, todoStateOf } from "../../plugins/ragents.todo/contract.ts";
import { boundedText, checkedMessage, filePath, quotedResource, toolInput, toolKind } from "../editor/messages.ts";
import { downloadAttachment, expandCommand, interruptStartedTurn, type EditorHost } from "../editor/editor-host.ts";
import { isSuperseded, openQuestionOf, type OpenQuestion } from "./questions.ts";

const OPEN_TIMEOUT_MS = 15_000;
const CANCEL_TIMEOUT_MS = 15_000;
/** The client shows these calls as a question and as the to-do list. */
const SHOWN_OTHERWISE: ReadonlySet<string> = new Set(["ask_user", "todo_write"]);
const TODO_STATUS = { pending: "pending", in_progress: "running", completed: "done" } as const;

interface SentPrompt {
  readonly id: string;
  readonly text: string;
}

type ToolEvent = Extract<RunChatEvent, { kind: "tool" }>;

export interface RunChatOptions {
  readonly host: EditorHost;
  readonly runId: string;
  readonly folder: string;
  readonly report: (event: SessionEvent) => void;
  /** Makes the host and the run's folder available before a message is sent. */
  readonly prepare: () => Promise<void>;
  readonly currentModel: () => Promise<string | undefined>;
}

const primaryTurns = (view: RunView | null): RunView["turns"] => view?.turns.filter(({ actorId }) => actorId === view.primaryActorId) ?? [];

const attachmentText = (attachment: PromptAttachment): string => {
  if (attachment.kind === "text") return quotedResource(attachment.name, attachment.text);
  if (attachment.kind === "data") return "";
  return `${attachment.name}: ${attachment.path}${attachment.lines ? ` (lines ${attachment.lines[0]} to ${attachment.lines[1]})` : ""}`;
};

const toolStarted = (event: ToolEvent, folder: string): SessionEvent => {
  const input = toolInput(event.arguments);
  const file = filePath(folder, input);
  const title = event.label ?? event.name;
  const shown = file && (path.relative(folder, file) || file);
  const command = event.name === "bash" && typeof input.command === "string" ? input.command : undefined;
  const kind = toolKind(event.name);
  const known: ToolKind = command !== undefined ? "command" : kind === "read" || kind === "search" ? kind : "other";
  return { type: "toolStarted", at: event.at, id: event.id, name: event.name || "tool", title: [title || "Tool call", shown].filter(Boolean).join(" "), kind: known,
    input: boundedText(command ?? (Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : "")) };
};

/** One run's chat as a session: turns the server's chat events into session events and sends the user's decisions. */
export class RunChat implements OpenSession {
  readonly #promptOf = new Map<string, string>();
  readonly #questions = new Map<string, OpenQuestion>();
  readonly #opened = Promise.withResolvers<void>();
  readonly #release: () => void;
  #sent: readonly SentPrompt[] = [];
  /** Nobody knows whether the server got these before the connection broke; the next replay tells. */
  #uncertain: readonly SentPrompt[] = [];
  #ends: readonly (() => void)[] = [];
  #queue: Promise<void> = Promise.resolve();
  #replay: RunChatEvent[] | undefined;
  #running = false;
  #endedTurns = 0;
  /** The last event closed a question; its answer comes back as a message next. */
  #answered = false;
  #model: string | undefined;

  private constructor(readonly options: RunChatOptions) {
    this.#release = options.host.rpc.subscribe(coreContracts.channels.chat, { runId: options.runId }, (event) => {
      this.#queue = this.#queue.then(() => this.#receive(event)).catch((cause: unknown) => this.#fail(cause));
    }, (cause) => this.#opened.reject(new Error(cause)));
  }

  static async open(options: RunChatOptions): Promise<RunChat> {
    const chat = new RunChat(options);
    const deadline = setTimeout(() => chat.#opened.reject(new Error("The host did not replay the chat within 15 seconds.")), OPEN_TIMEOUT_MS);
    try { await chat.#opened.promise; return chat; }
    catch (cause) { chat.close(); throw cause; }
    finally { clearTimeout(deadline); }
  }

  close(): void { this.#release(); }

  #fail(cause: unknown): void {
    this.#opened.reject(cause);
    console.error(`The chat of run ${this.options.runId} could not be shown: ${cause instanceof Error ? cause.message : String(cause)}`);
  }

  #view(): Promise<RunView | null> { return this.options.host.rpc.call(runContracts.view, { runId: this.options.runId }); }

  async #receive(event: RunChatEvent): Promise<void> {
    if (event.kind === "reset") { this.#replay = []; return; }
    if (!this.#replay) { await this.#live(event); return; }
    if (event.kind !== "replay-end") { this.#replay.push(event); return; }
    const events = this.#replay;
    this.#replay = undefined;
    await this.#replayed(events);
    this.#opened.resolve();
  }

  async #replayed(events: readonly RunChatEvent[]): Promise<void> {
    const { report } = this.options;
    const [view, model] = await Promise.all([this.#view(), this.options.currentModel()]);
    this.#endedTurns = 0;
    this.#questions.clear();
    this.#running = false;
    this.#model = model;
    report({ type: "reset" });
    report({ type: "settings", model });
    for (const event of events) this.#take(event, view);
    this.#sent = this.#sent.filter((prompt) => !this.#uncertain.includes(prompt));
    this.#uncertain = [];
    if (!this.#continues(view)) report({ type: "turnEnded", outcome: "cancelled" });
    report({ type: "ready" });
  }

  async #live(event: RunChatEvent): Promise<void> {
    const needsView = event.kind === "turn-done" || event.kind === "action-resolved" || (event.kind === "user" && this.#answered);
    const view = needsView ? await this.#view() : null;
    this.#take(event, view);
    if (event.kind === "action-resolved" && !this.#continues(view)) this.#end({ type: "turnEnded", outcome: "completed" });
  }

  #take(event: RunChatEvent, view: RunView | null): void {
    const isAnswer = this.#answered && event.kind === "user" && view?.inputs.find(({ id }) => id === event.inputId)?.origin !== "human";
    if (event.kind !== "status") this.#answered = event.kind === "action-resolved";
    if (event.kind === "turn-done") this.#endTurn(view);
    else if (event.kind === "action-resolved") this.#closeQuestion(event);
    else if (!isAnswer) this.#show(event);
  }

  /** Whether the shown turn still waits for something: a turn, an input that starts one, or the user. The view may be ahead of the events. */
  #continues(view: RunView | null): boolean {
    return primaryTurns(view).length > this.#endedTurns || this.#questions.size > 0
      || (view?.inputs.some(({ actorId, lifecycle }) => actorId === view.primaryActorId && lifecycle.kind === "pending") ?? false);
  }

  #end(event: Extract<SessionEvent, { type: "turnEnded" }>): void {
    this.options.report(event);
    const ends = this.#ends;
    this.#ends = [];
    for (const resolve of ends) resolve();
  }

  /** A question ends the server's turn, and the answer starts the next one; for the user it is one turn that waits. */
  #endTurn(view: RunView | null): void {
    const turn = primaryTurns(view)[this.#endedTurns];
    this.#endedTurns += 1;
    const at = turn?.finishedAt ?? undefined;
    if (turn?.status === "failed") this.#end({ type: "turnEnded", at, outcome: "failed", error: turn.reason ?? "The turn failed." });
    else if (turn?.status !== "completed") this.#end({ type: "turnEnded", at, outcome: "cancelled" });
    else if (this.#questions.size === 0) this.#end({ type: "turnEnded", at, outcome: "completed" });
  }

  #closeQuestion(event: Extract<RunChatEvent, { kind: "action-resolved" }>): void {
    const question = this.#questions.get(event.actionId);
    if (!question) return;
    this.#questions.delete(event.actionId);
    this.options.report({ type: "questionClosed", id: event.actionId, ...event.status === "approved" ? { answers: question.answersOf(event.result) } : {} });
    if (isSuperseded(event) && !this.#running) this.#end({ type: "turnEnded", outcome: "completed" });
  }

  #promptIdOf(inputId: string, text: string): string {
    const known = this.#promptOf.get(inputId);
    if (known) return known;
    const sent = this.#sent.findLast((prompt) => prompt.text === text.trim());
    this.#sent = this.#sent.filter((prompt) => prompt !== sent);
    const id = sent?.id ?? inputId;
    this.#promptOf.set(inputId, id);
    return id;
  }

  #show(event: RunChatEvent): void {
    const { report, folder, host } = this.options;
    switch (event.kind) {
      case "user":
        report({ type: "userMessage", at: event.at, id: this.#promptIdOf(event.inputId ?? "", event.text), text: event.text,
          attachments: event.attachments?.map((attachment): MessageAttachment => ({
            name: attachment.name, mediaType: attachment.mediaType, read: () => downloadAttachment(host.address, attachment),
          })) });
        return;
      case "steered": report({ type: "messageTaken", id: this.#promptOf.get(event.inputId) ?? event.inputId }); return;
      case "text": report({ type: "text", at: event.at, text: event.delta }); return;
      case "thinking": report({ type: "reasoning", at: event.at, text: event.delta }); return;
      case "system": report({ type: event.systemKind === "trigger" ? "turnStarted" : "notice", at: event.at, text: event.text }); return;
      case "tool": if (!SHOWN_OTHERWISE.has(event.name)) report(toolStarted(event, folder)); return;
      case "tool-result": report({ type: "toolEnded", id: event.id, ok: !event.isError, output: boundedText(event.result) }); return;
      case "action": {
        const question = openQuestionOf(event);
        if (!question) { report({ type: "notice", at: event.at, text: `${event.text} (open the run in RAgents to decide)` }); return; }
        this.#questions.set(event.actionId, question);
        report({ type: "questionAsked", at: event.at, id: event.actionId, questions: question.questions });
        return;
      }
      case "status":
        if (event.running && !this.#running) report({ type: "turnStarted" });
        this.#running = event.running;
        if (event.startup?.status === "failed") this.#end({ type: "turnEnded", outcome: "failed", error: event.startup.message });
        return;
      case "plugin": {
        if (event.pluginId !== TODO_PLUGIN_ID || event.type !== "state-replaced") return;
        const state = todoStateOf((event.payload as { state?: unknown } | undefined)?.state);
        if (state) report({ type: "todo", at: event.at, items: state.todos.map(({ content, status }) => ({ text: content, status: TODO_STATUS[status] })) });
      }
    }
  }

  async sendPrompt(prompt: Prompt): Promise<void> {
    const { host: { rpc, bootstrap }, runId, prepare, report } = this.options;
    await prepare();
    if (prompt.model && prompt.model !== this.#model) {
      await rpc.call(coreContracts.startOptions.select, { runId, optionId: modelStartOptionId, value: { model: prompt.model } });
      this.#model = prompt.model;
      report({ type: "settings", model: prompt.model });
    }
    const command = expandCommand(bootstrap, prompt.text);
    const { text, attachments } = checkedMessage([command?.text ?? prompt.text, ...prompt.attachments.map(attachmentText)], prompt.attachments.flatMap((attachment) =>
      attachment.kind === "data" ? [{ name: attachment.name, mediaType: attachment.mediaType, data: attachment.data.toString("base64") }] : []));
    const sent = { id: prompt.id, text: text.trim() };
    this.#sent = [...this.#sent, sent];
    try { await rpc.call(coreContracts.chat.send, { runId, text, attachments, ...command ? { entry: command.entry } : {} }); }
    catch (cause) {
      if (cause instanceof RpcError && cause.code === RPC_ERROR_CODES.connectionClosed) this.#uncertain = [...this.#uncertain, sent];
      else this.#sent = this.#sent.filter((prompt) => prompt !== sent);
      throw cause;
    }
  }

  /** Without a running turn the open questions are what the user cancels. */
  async cancel(): Promise<void> {
    const { host: { rpc }, runId } = this.options;
    const ended = new Promise<void>((resolve) => { this.#ends = [...this.#ends, resolve]; });
    if (!this.#running) for (const question of [...this.#questions.values()]) await question.answer(rpc, runId, "dismissed");
    await interruptStartedTurn(rpc, runId);
    let deadline: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => { deadline = setTimeout(() => reject(new Error("The turn did not end in time.")), CANCEL_TIMEOUT_MS); });
    try { await Promise.race([ended, late]); } finally { clearTimeout(deadline); }
  }

  async answerQuestion(id: string, answers: readonly Answer[] | "dismissed"): Promise<void> {
    const question = this.#questions.get(id);
    if (!question) throw new Error("This question is no longer open.");
    await question.answer(this.options.host.rpc, this.options.runId, answers);
  }

  decideApproval(): Promise<void> { return Promise.reject(new Error("RAgents asks for permission as a question, not per tool call.")); }
  setApprovalMode(): Promise<void> { return Promise.reject(new Error("RAgents offers no approval mode here.")); }
}
