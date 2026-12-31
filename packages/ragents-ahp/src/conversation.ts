import { ActionType, chatReducer, ChatInputAnswerState, ChatInputAnswerValueKind, ChatInputQuestionKind, ChatInputResponseKind, ConfirmationOptionKind,
  MessageAttachmentKind, MessageKind, PendingMessageKind, ResponsePartKind, ToolCallCancellationReason, ToolCallConfirmationReason, ToolCallStatus,
  ToolResultContentType, TurnState, type ActiveTurn, type ChatAction, type ChatInputAnswer, type ChatInputQuestion, type ChatState, type Message, type PendingMessage,
  type ResponsePart, type ToolCallState, type Turn } from "@microsoft/agent-host-protocol";
import type { Answer, MessageAttachment, Question, SessionEvent, TodoItem, ToolKind } from "./backend.ts";

const TOOL_KINDS: Readonly<Record<ToolKind, string | undefined>> = { command: "terminal", read: "read", search: "search", other: undefined };
const TODO_MARKS: Readonly<Record<TodoItem["status"], string>> = { pending: "[ ]", running: "[>]", done: "[x]" };

const questionId = (index: number): string => `question-${index + 1}`;

const inputQuestion = (question: Question, index: number): ChatInputQuestion => {
  const base = { id: questionId(index), title: question.title, message: question.text, required: true };
  if (question.options.length === 0) return { ...base, kind: ChatInputQuestionKind.Text };
  return {
    ...base,
    kind: question.multiple ? ChatInputQuestionKind.MultiSelect : ChatInputQuestionKind.SingleSelect,
    options: question.options.map(({ label, description }) => ({ id: label, label, ...description ? { description } : {} })),
    allowFreeformInput: question.freeText,
  };
};

const inputAnswer = (question: Question, answer: Answer): ChatInputAnswer => {
  if ("text" in answer && question.options.length === 0) return { state: ChatInputAnswerState.Submitted, value: { kind: ChatInputAnswerValueKind.Text, value: answer.text } };
  const selected = "text" in answer ? [] : answer.selected;
  const freeformValues = "text" in answer ? [answer.text] : undefined;
  return { state: ChatInputAnswerState.Submitted, value: question.multiple
    ? { kind: ChatInputAnswerValueKind.SelectedMany, value: [...selected], freeformValues }
    : { kind: ChatInputAnswerValueKind.Selected, value: selected[0] ?? "", freeformValues } };
};

/** The backend's answer from a client's; undefined when the question was left open. */
const answerOf = (answer: ChatInputAnswer | undefined): Answer | undefined => {
  if (!answer || answer.state !== ChatInputAnswerState.Submitted) return undefined;
  const { value } = answer;
  if (value.kind === ChatInputAnswerValueKind.Text) return value.value.trim() ? { text: value.value } : undefined;
  if (value.kind !== ChatInputAnswerValueKind.Selected && value.kind !== ChatInputAnswerValueKind.SelectedMany) return undefined;
  const text = value.freeformValues?.filter((entry) => entry.trim()).join("\n");
  if (text) return { text };
  const selected = value.kind === ChatInputAnswerValueKind.Selected ? [value.value] : value.value;
  return selected.some(Boolean) ? { selected: selected.filter(Boolean) } : undefined;
};

const partKey = (part: ResponsePart): string => {
  switch (part.kind) {
    case ResponsePartKind.Markdown:
    case ResponsePartKind.Reasoning: return JSON.stringify([part.kind, part.content]);
    case ResponsePartKind.ToolCall: return JSON.stringify([part.kind, part.toolCall.toolCallId, part.toolCall.status]);
    case ResponsePartKind.InputRequest: return JSON.stringify([part.kind, part.request.id, part.response]);
    default: return JSON.stringify(part);
  }
};

const turnKey = (turn: Turn): string => JSON.stringify([turn.id, turn.state, turn.responseParts.map(partKey)]);

const isStreamed = (part: ResponsePart | undefined): part is Extract<ResponsePart, { content: string; id: string }> =>
  part?.kind === ResponsePartKind.Markdown || part?.kind === ResponsePartKind.Reasoning;

const isExtendedBy = (known: readonly ResponsePart[], parts: readonly ResponsePart[]): boolean => known.length <= parts.length
  && known.every((part, index) => partKey(part) === partKey(parts[index]!)
    || (index === known.length - 1 && isStreamed(part) && parts[index]!.kind === part.kind && (parts[index] as typeof part).content.startsWith(part.content)));

const isOpen = (tool: ToolCallState): boolean => tool.status !== ToolCallStatus.Completed && tool.status !== ToolCallStatus.Cancelled;

export type PublishAttachment = (messageId: string, index: number, attachment: MessageAttachment) => string;

/** The chat of one session: turns the backend's events into protocol actions and keeps the resulting state. */
export class Conversation {
  #state: ChatState;
  #model: string | undefined;
  #now: string | undefined;
  /** The prompt a client started and the backend has not reported yet. */
  #unreported: string | undefined;
  #todo: readonly TodoItem[] = [];
  #notices: readonly string[] = [];
  #trouble: string | undefined;
  readonly #accepted = new Set<string>();
  readonly #questions = new Map<string, readonly Question[]>();

  /** While replaying, times come from the events instead of the clock. */
  constructor(state: ChatState, readonly onAction: (action: ChatAction) => void, readonly attach: PublishAttachment, readonly replaying = false) {
    this.#state = state;
  }

  get state(): ChatState { return this.#state; }
  get model(): string | undefined { return this.#model; }

  apply(action: ChatAction, publish = this.onAction): void {
    this.#state = chatReducer(this.#state, action);
    publish(action);
  }

  handle(event: SessionEvent): void {
    if (this.replaying) this.#now = event.at ?? this.#now;
    switch (event.type) {
      case "settings": this.#model = event.model; return;
      case "userMessage": this.#userMessage(event); return;
      case "messageTaken": this.#messageTaken(event.id); return;
      case "turnStarted":
        if (!this.#startWaiting() && event.text !== undefined) this.#system(event.text);
        return;
      case "text": if (event.text) this.#stream(ResponsePartKind.Markdown, event.text); return;
      case "reasoning": if (event.text) this.#stream(ResponsePartKind.Reasoning, event.text); return;
      case "notice": this.#notice(event.text); return;
      case "toolStarted": this.#toolStarted(event); return;
      case "toolEnded": this.#toolEnded(event); return;
      case "approvalRequested": this.#approvalRequested(event); return;
      case "approvalClosed": this.#approvalClosed(event.toolId, event.allowed); return;
      case "questionAsked": this.#ask(event.id, event.questions); return;
      case "questionClosed": this.#questionClosed(event.id, event.answers); return;
      case "todo": this.#setTodo(event.items); return;
      case "turnEnded": this.#turnEnded(event); return;
    }
  }

  /** A client's own prompt; the backend reports it later under the same id. */
  startPrompt(id: string, message: Message, startedAt: string, publish = this.onAction, queuedMessageId?: string): void {
    this.#unreported = id;
    this.apply({ type: ActionType.ChatTurnStarted, turnId: id, startedAt, message, ...queuedMessageId ? { queuedMessageId } : {} }, publish);
    this.#flushNotices();
  }

  fail(turnId: string, message: string): void {
    if (this.#state.activeTurn?.id !== turnId) return;
    this.apply({ type: ActionType.ChatError, turnId, duration: this.#duration(), part: { kind: ResponsePartKind.Error, error: { errorType: "agent", message } } });
    this.#activity(undefined);
  }

  accept(messageId: string): void { this.#accepted.add(messageId); }
  isAccepted(messageId: string): boolean { return this.#accepted.has(messageId); }

  dropWaiting(messageId: string): void {
    if (this.#state.queuedMessages?.some(({ id }) => id === messageId)) this.#removeWaiting(messageId);
  }

  /** The message a client queued for the time after the running turn; messages the backend already has go first. */
  get nextQueued(): PendingMessage | undefined {
    return this.#state.queuedMessages?.some(({ id }) => this.#accepted.has(id)) ? undefined : this.#state.queuedMessages?.[0];
  }

  tool(toolId: string): ToolCallState | undefined {
    const part = this.#state.activeTurn?.responseParts.find((part) => part.kind === ResponsePartKind.ToolCall && part.toolCall.toolCallId === toolId);
    return part?.kind === ResponsePartKind.ToolCall ? part.toolCall : undefined;
  }

  isAsked(requestId: string): boolean { return this.#questions.has(requestId); }

  /** The answers in the order of the questions, or the reason why they are incomplete. */
  answersFrom(requestId: string, given: Record<string, ChatInputAnswer> | undefined): readonly Answer[] | string {
    const drafts = this.#state.activeTurn?.responseParts.find((part) => part.kind === ResponsePartKind.InputRequest && part.request.id === requestId);
    const all = { ...drafts?.kind === ResponsePartKind.InputRequest ? drafts.request.answers : {}, ...given };
    const answers = this.#questions.get(requestId)!.map((_question, index) => answerOf(all[questionId(index)]));
    const missing = answers.findIndex((answer) => answer === undefined);
    return missing < 0 ? answers as readonly Answer[] : `Question ${missing + 1} has no answer.`;
  }

  /** Takes over a conversation the backend reported again, publishing only what differs. */
  adopt(next: Conversation): void {
    const old = this.#state;
    const unreported = !next.#state.activeTurn && !next.#state.turns.some(({ id }) => id === this.#unreported) ? this.#unreported : undefined;
    const waiting = unreported !== undefined && old.activeTurn?.id === unreported;
    const failed = old.turns.find(({ id }) => id === unreported);
    const completed = [...next.#state.turns, ...failed ? [failed] : []];
    this.#model = next.#model;
    this.#todo = next.#todo;
    this.#notices = next.#notices;
    this.#questions.clear();
    for (const [id, questions] of next.#questions) this.#questions.set(id, questions);
    this.#adoptWaiting(next);
    const turns: readonly (Turn | ActiveTurn)[] = [...completed, ...next.#state.activeTurn ? [next.#state.activeTurn] : []];
    const differing = old.turns.findIndex((turn, index) => !completed[index] || turnKey(turn) !== turnKey(completed[index]));
    const kept = differing < 0 ? old.turns.length : differing;
    const continued = kept === old.turns.length && old.activeTurn?.id !== undefined && turns[kept]?.id === old.activeTurn.id
      && isExtendedBy(old.activeTurn.responseParts, turns[kept]!.responseParts) ? old.activeTurn.responseParts : undefined;
    const moved = waiting && (kept < old.turns.length || kept < turns.length) ? old.activeTurn : undefined;
    if (kept < old.turns.length || moved || (old.activeTurn && !continued && !waiting)) {
      this.apply({ type: ActionType.ChatTruncated, ...kept > 0 ? { turnId: old.turns[kept - 1]!.id } : {} });
    }
    turns.slice(kept).forEach((turn, index) => this.#republish(turn, index === 0 ? continued : undefined));
    // The waiting prompt comes after everything that happened before it was sent.
    if (moved) this.#republish(moved, undefined);
    this.#trouble = undefined;
    this.#activity(next.#state.activity);
    this.#unreported = unreported;
  }

  #adoptWaiting(next: Conversation): void {
    const waiting = next.#state.queuedMessages ?? [];
    for (const { id } of this.#state.queuedMessages ?? []) {
      if (this.#accepted.has(id) && !waiting.some((message) => message.id === id)) this.#removeWaiting(id);
    }
    for (const { id, message } of waiting) {
      this.#accepted.add(id);
      if (!this.#state.queuedMessages?.some((known) => known.id === id)) this.#addWaiting(id, message);
    }
  }

  #republish(turn: Turn | ActiveTurn, known: readonly ResponsePart[] | undefined): void {
    const turnId = turn.id;
    if (!known) this.apply({ type: ActionType.ChatTurnStarted, turnId, startedAt: turn.startedAt ?? new Date().toISOString(), message: turn.message });
    const last = known?.at(-1);
    if (isStreamed(last)) {
      const content = (turn.responseParts[known!.length - 1] as typeof last).content.slice(last.content.length);
      if (content) this.apply({ type: last.kind === ResponsePartKind.Markdown ? ActionType.ChatDelta : ActionType.ChatReasoning, turnId, partId: last.id, content });
    }
    for (const part of turn.responseParts.slice(known?.length ?? 0)) {
      if (part.kind === ResponsePartKind.Error) continue;
      if (part.kind === ResponsePartKind.InputRequest && part.response === undefined) this.apply({ type: ActionType.ChatInputRequested, request: part.request });
      else this.apply({ type: ActionType.ChatResponsePart, turnId, part });
      if (part.kind === ResponsePartKind.ToolCall && part.toolCall.status === ToolCallStatus.PendingConfirmation) {
        const { toolCallId, invocationMessage } = part.toolCall;
        this.apply({ type: ActionType.ChatToolCallReady, turnId, toolCallId, invocationMessage });
      }
    }
    if (!("state" in turn)) return;
    const duration = turn.duration ?? 0;
    const error = turn.responseParts.find((part) => part.kind === ResponsePartKind.Error);
    if (error) this.apply({ type: ActionType.ChatError, turnId, duration, part: error });
    else this.apply({ type: turn.state === TurnState.Cancelled ? ActionType.ChatTurnCancelled : ActionType.ChatTurnComplete, turnId, duration });
  }

  #duration(): number {
    const { activeTurn } = this.#state;
    return activeTurn ? Math.max(0, Date.parse(this.#now ?? new Date().toISOString()) - Date.parse(activeTurn.startedAt)) : 0;
  }

  #start(id: string, message: Message, queuedMessageId?: string): void {
    this.apply({ type: ActionType.ChatTurnStarted, turnId: id, startedAt: this.#now ?? new Date().toISOString(), message, ...queuedMessageId ? { queuedMessageId } : {} });
    this.#flushNotices();
  }

  #system(text: string): void {
    if (this.#state.activeTurn) { this.#notice(text); return; }
    this.#start(`turn-${this.#state.turns.length + 1}`, { text, origin: { kind: MessageKind.SystemNotification } });
  }

  #startWaiting(): boolean {
    if (this.#state.activeTurn) return true;
    const next = this.#state.queuedMessages?.find(({ id }) => this.#accepted.has(id));
    if (!next) return false;
    this.#accepted.delete(next.id);
    this.#start(next.id, next.message, next.id);
    return true;
  }

  #turnId(): string {
    if (!this.#startWaiting()) this.#system("Continued");
    return this.#state.activeTurn!.id;
  }

  #flushNotices(): void {
    const notices = this.#notices;
    this.#notices = [];
    for (const text of notices) this.#notice(text);
  }

  #notice(text: string): void {
    const { activeTurn } = this.#state;
    if (!activeTurn) { this.#notices = [...this.#notices, text]; return; }
    this.apply({ type: ActionType.ChatResponsePart, turnId: activeTurn.id, part: { kind: ResponsePartKind.SystemNotification, content: { markdown: text } } });
  }

  #addWaiting(id: string, message: Message): void {
    this.apply({ type: ActionType.ChatPendingMessageSet, kind: PendingMessageKind.Steering, id, message });
  }

  #removeWaiting(id: string): void {
    this.#accepted.delete(id);
    const kind = this.#state.queuedMessages?.find((message) => message.id === id)?.kind ?? PendingMessageKind.Queued;
    this.apply({ type: ActionType.ChatPendingMessageRemoved, kind, id });
  }

  #userMessage(event: Extract<SessionEvent, { type: "userMessage" }>): void {
    if (this.#unreported === event.id) this.#unreported = undefined;
    const { activeTurn, turns, queuedMessages } = this.#state;
    if (activeTurn?.id === event.id || turns.some(({ id }) => id === event.id)) return;
    if (queuedMessages?.some(({ id }) => id === event.id)) { this.#accepted.add(event.id); return; }
    const message: Message = {
      text: event.text,
      origin: { kind: MessageKind.User },
      ...this.#model ? { model: { id: this.#model } } : {},
      ...event.attachments?.length ? { attachments: event.attachments.map((attachment, index) => ({
        type: MessageAttachmentKind.Resource as const, label: attachment.name, contentType: attachment.mediaType,
        displayKind: attachment.mediaType.startsWith("image/") ? "image" : "document", uri: this.attach(event.id, index, attachment),
      })) } : {},
    };
    if (!activeTurn) { this.#start(event.id, message); return; }
    this.#accepted.add(event.id);
    this.#addWaiting(event.id, message);
  }

  #messageTaken(id: string): void {
    const waiting = this.#state.queuedMessages?.find((message) => message.id === id);
    if (!waiting) return;
    this.#accepted.delete(id);
    this.#end(ActionType.ChatTurnComplete);
    this.#start(id, waiting.message, id);
    if (this.#todo.length > 0) this.#showTodo();
  }

  #stream(kind: ResponsePartKind.Markdown | ResponsePartKind.Reasoning, content: string): void {
    const turnId = this.#turnId();
    const parts = this.#state.activeTurn!.responseParts;
    const last = parts.at(-1);
    if (last?.kind === kind) {
      this.apply({ type: kind === ResponsePartKind.Markdown ? ActionType.ChatDelta : ActionType.ChatReasoning, turnId, partId: last.id, content });
    } else {
      this.apply({ type: ActionType.ChatResponsePart, turnId, part: { kind, id: `${turnId}-${parts.length + 1}`, content } });
    }
  }

  #toolStarted(event: Extract<SessionEvent, { type: "toolStarted" }>): void {
    const turnId = this.#turnId();
    if (this.tool(event.id)) return;
    const toolKind = TOOL_KINDS[event.kind];
    this.#startTool(turnId, event.id, event.name, event.title, toolKind ? { toolKind } : undefined,
      event.kind === "command" ? JSON.stringify({ command: event.input }) : event.input);
  }

  #startTool(turnId: string, toolCallId: string, toolName: string, title: string, _meta?: Record<string, unknown>, toolInput?: string): void {
    this.apply({ type: ActionType.ChatToolCallStart, turnId, toolCallId, toolName, displayName: title, ..._meta ? { _meta } : {} });
    this.apply({ type: ActionType.ChatToolCallReady, turnId, toolCallId, invocationMessage: title, confirmed: ToolCallConfirmationReason.NotNeeded,
      ...toolInput ? { toolInput } : {} });
  }

  #toolEnded(event: Extract<SessionEvent, { type: "toolEnded" }>): void {
    const tool = this.tool(event.id);
    if (!tool || !isOpen(tool)) return;
    this.apply({ type: ActionType.ChatToolCallComplete, turnId: this.#state.activeTurn!.id, toolCallId: event.id, result: {
      success: event.ok, pastTenseMessage: tool.displayName, content: event.output ? [{ type: ToolResultContentType.Text, text: event.output }] : [],
      ...event.ok ? {} : { error: { message: event.output } },
    } });
  }

  #approvalRequested(event: Extract<SessionEvent, { type: "approvalRequested" }>): void {
    const tool = this.tool(event.toolId);
    if (!tool || !isOpen(tool)) throw new Error(`The approval names no running tool call: ${event.toolId}`);
    this.apply({ type: ActionType.ChatToolCallReady, turnId: this.#state.activeTurn!.id, toolCallId: event.toolId, invocationMessage: event.text ?? tool.displayName,
      confirmationTitle: tool.displayName, ...event.choices ? { options: event.choices.map(({ id, title, allows }) => ({
        id, label: title, kind: allows ? ConfirmationOptionKind.Approve : ConfirmationOptionKind.Deny,
      })) } : {} });
  }

  #approvalClosed(toolCallId: string, allowed: boolean): void {
    if (this.tool(toolCallId)?.status !== ToolCallStatus.PendingConfirmation) return;
    const base = { type: ActionType.ChatToolCallConfirmed as const, turnId: this.#state.activeTurn!.id, toolCallId };
    this.apply(allowed ? { ...base, approved: true, confirmed: ToolCallConfirmationReason.UserAction }
      : { ...base, approved: false, reason: ToolCallCancellationReason.Denied });
  }

  #ask(id: string, questions: readonly Question[]): void {
    this.#turnId();
    this.#questions.set(id, questions);
    this.apply({ type: ActionType.ChatInputRequested, request: { id, questions: questions.map(inputQuestion) } });
  }

  #questionClosed(id: string, answers: readonly Answer[] | undefined): void {
    const questions = this.#questions.get(id);
    if (!questions) return;
    this.#questions.delete(id);
    this.apply({ type: ActionType.ChatInputCompleted, requestId: id, response: answers ? ChatInputResponseKind.Accept : ChatInputResponseKind.Cancel,
      ...answers ? { answers: Object.fromEntries(questions.map((question, index) => [questionId(index), inputAnswer(question, answers[index]!)])) } : {} });
    if (!answers && this.#state.activeTurn?.id.startsWith("open-question-")) this.#end(ActionType.ChatTurnComplete);
  }

  #setTodo(items: readonly TodoItem[]): void {
    this.#todo = items;
    if (this.#state.activeTurn && (items.length > 0 || this.tool(this.#todoId()))) this.#showTodo();
  }

  #todoId(): string { return `${this.#state.activeTurn!.id}-todo`; }

  #todoLabel(): string {
    const running = this.#todo.find(({ status }) => status === "running");
    return `${this.#todo.filter(({ status }) => status === "done").length}/${this.#todo.length}${running ? `: ${running.text}` : ""}`;
  }

  #todoText(): string { return this.#todo.map(({ status, text }) => `${TODO_MARKS[status]} ${text}`).join("\n"); }

  /** One entry per turn that changes in place; it stays running so that clients keep updating it. */
  #showTodo(): void {
    const turnId = this.#state.activeTurn!.id;
    const toolCallId = this.#todoId();
    const title = `To-do ${this.#todoLabel()}`;
    if (!this.tool(toolCallId)) this.#startTool(turnId, toolCallId, "todo", "To-do list");
    const progressMessage = this.#todoText();
    this.apply({ type: ActionType.ChatToolCallReady, turnId, toolCallId, invocationMessage: title, confirmed: ToolCallConfirmationReason.NotNeeded, _meta: { progressMessage } });
    this.apply({ type: ActionType.ChatToolCallContentChanged, turnId, toolCallId, content: [{ type: ToolResultContentType.Text, text: progressMessage }] });
    this.#activity(this.#todo.some(({ status }) => status !== "done") ? this.#todoLabel() : undefined);
  }

  /** Shown until the backend reports the conversation again. */
  setTrouble(reason: string): void {
    this.#trouble = reason;
    this.#activity(undefined);
  }

  #activity(progress: string | undefined): void {
    const activity = progress ?? this.#trouble;
    if (this.#state.activity !== activity) this.apply({ type: ActionType.ChatActivityChanged, activity });
  }

  #end(type: ActionType.ChatTurnComplete | ActionType.ChatTurnCancelled): void {
    const { activeTurn } = this.#state;
    if (!activeTurn) return;
    this.#completeTodo(activeTurn.id);
    this.apply({ type, turnId: activeTurn.id, duration: this.#duration() });
    this.#activity(undefined);
  }

  #completeTodo(turnId: string): void {
    const toolCallId = this.#todoId();
    if (!this.tool(toolCallId)) return;
    this.apply({ type: ActionType.ChatToolCallComplete, turnId, toolCallId,
      result: { success: true, pastTenseMessage: `To-do ${this.#todoLabel()}`, content: [{ type: ToolResultContentType.Text, text: this.#todoText() }] } });
  }

  #turnEnded(event: Extract<SessionEvent, { type: "turnEnded" }>): void {
    const { activeTurn } = this.#state;
    if (!activeTurn) return;
    if (event.outcome === "failed") { this.#completeTodo(activeTurn.id); this.fail(activeTurn.id, event.error); }
    else this.#end(event.outcome === "cancelled" ? ActionType.ChatTurnCancelled : ActionType.ChatTurnComplete);
    this.#reopenQuestions();
  }

  /** A question outlives its turn, for example after a restart of the backend; clients answer only in a running turn. */
  #reopenQuestions(): void {
    for (const [id, questions] of this.#questions) {
      if (!this.#state.activeTurn) this.#start(`open-question-${id}`, { text: "Open question", origin: { kind: MessageKind.SystemNotification } });
      this.apply({ type: ActionType.ChatInputRequested, request: { id, questions: questions.map(inputQuestion) } });
    }
  }
}
