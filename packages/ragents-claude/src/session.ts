import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { capabilitiesFrom, type Capabilities } from "./capabilities.ts";
import { ClaudeProcess } from "./claude-process.ts";
import type { ClaudeConnection } from "./control-channel.ts";
import { ClaudeError } from "./errors.ts";
import { EventReader } from "./event-reader.ts";
import type { Answers, ClaudeEvent } from "./events.ts";
import { findClaude } from "./find-claude.ts";
import { objectFrom, objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";
import { permissionEvent, type PermissionDecision } from "./permissions.ts";
import { titleFrom } from "./prompt-text.ts";
import { answersFrom, QUESTION_TOOL, questionsFrom } from "./questions.ts";
import { RelayConnection } from "./relay/connection.ts";
import { readConversation, readTitle } from "./stored-sessions.ts";

const START_TIMEOUT_MS = 60_000;
const CANCEL_TIMEOUT_MS = 2000;

const STREAM_OPTIONS = [
  "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
  "--include-partial-messages", "--forward-subagent-text", "--replay-user-messages",
  "--permission-prompts", "host", "--permission-prompt-tool", "stdio",
];

export interface ClaudeOptions {
  readonly folder: string;
  /** The claude program; without it the first one on PATH. */
  readonly claudePath?: string;
  readonly environment?: NodeJS.ProcessEnv;
}

export interface SessionOptions extends ClaudeOptions {
  /** The id of an earlier session to continue. */
  readonly resume?: string;
  /** The id of a new session, a UUID; without it one is generated. */
  readonly id?: string;
  /** Without a model or mode, the user's own settings decide. */
  readonly model?: string;
  readonly permissionMode?: string;
  /** Called in order; the title of a resumed session arrives before open resolves. */
  readonly onEvent: (event: ClaudeEvent) => void;
}

export interface JoinOptions extends Pick<SessionOptions, "environment" | "onEvent"> {
  readonly id: string;
  /** Where the relay of the editor listens. */
  readonly socket: string;
}

export interface Image {
  readonly mediaType: string;
  readonly data: Buffer;
}

interface OpenRequest {
  readonly isQuestion: boolean;
  readonly input: JsonObject;
}

const contentWith = (prompt: string, images: readonly Image[]): readonly JsonObject[] => [
  ...images.map(({ mediaType, data }) => ({ type: "image", source: { type: "base64", media_type: mediaType, data: data.toString("base64") } })),
  ...prompt ? [{ type: "text", text: prompt }] : [],
];

const assertFolder = async (folder: string): Promise<void> => {
  if (!await stat(folder).then((entry) => entry.isDirectory(), () => false)) {
    throw new ClaudeError("folder-not-found", `The folder ${folder} does not exist.`);
  }
};

const startError = (failure: JsonObject | undefined, exitDetails: string): ClaudeError => {
  const reason = textsFrom(failure?.errors).join("\n") || exitDetails;
  return failure?.startup_failure_reason === "resume_target_not_found"
    ? new ClaudeError("session-not-found", reason)
    : new ClaudeError("start-failed", `Claude Code could not start: ${reason}`);
};

const lastOf = <Type extends ClaudeEvent["type"]>(events: readonly ClaudeEvent[], type: Type) =>
  events.findLast((event): event is Extract<ClaudeEvent, { type: Type }> => event.type === type);

export class ClaudeSession {
  /** An editor started the process and ends it. */
  readonly isJoined: boolean;
  readonly #requests = new Map<string, OpenRequest>();
  /** Prompts that Claude Code has not confirmed yet. */
  readonly #unconfirmed = new Set<string>();
  #process!: ClaudeConnection;
  #reader: EventReader | undefined;
  #capabilities!: Capabilities;
  #startFailure: JsonObject | undefined;
  #title: string | undefined;
  #turnRuns = false;
  #backgroundTasks = 0;
  #closing: Promise<void> | undefined;
  /** Set as soon as the process has ended. */
  #exitDetails: string | undefined;
  #id: string;

  private constructor(private readonly options: Pick<SessionOptions, "environment" | "onEvent">, id: string, joined: boolean) {
    this.#id = id;
    this.isJoined = joined;
  }

  static async open(options: SessionOptions): Promise<ClaudeSession> {
    const session = new ClaudeSession(options, options.resume ?? options.id ?? randomUUID(), false);
    await session.#start(options);
    return session;
  }

  /** Takes part in a session that runs in an editor; the whole conversation is reported before this resolves. */
  static async join(options: JoinOptions): Promise<ClaudeSession> {
    const session = new ClaudeSession(options, options.id, true);
    await session.#join(options.socket);
    return session;
  }

  /** Changes when the conversation is cleared; see the event sessionReplaced. */
  get id(): string {
    return this.#id;
  }

  /** As reported at the start; later changes of the mode arrive as events. */
  get capabilities(): Capabilities {
    return this.#capabilities;
  }

  /** Ending it now would lose work: a turn, an open request or something in the background. */
  get isBusy(): boolean {
    return this.#turnRuns || this.#requests.size > 0 || this.#backgroundTasks > 0;
  }

  /** Sends a prompt, also into a running turn, and returns the id under which userMessage reports it. */
  send(prompt: string, images: readonly Image[] = []): string {
    this.#assertOpen();
    const id = randomUUID();
    this.#turnRuns = true;
    this.#unconfirmed.add(id);
    this.#process.send({ type: "user", uuid: id, message: { role: "user", content: images.length === 0 ? prompt : contentWith(prompt, images) } });
    if (this.#title === undefined) this.#setTitle(titleFrom(prompt));
    return id;
  }

  /** Interrupts the running turn; its end follows as an event. */
  async cancel(): Promise<void> {
    await this.#request({ subtype: "interrupt" });
  }

  async setModel(id: string): Promise<void> {
    await this.#request({ subtype: "set_model", model: id });
  }

  async setPermissionMode(id: string): Promise<void> {
    await this.#request({ subtype: "set_permission_mode", mode: id });
  }

  answerQuestions(requestId: string, answers: Answers): void {
    const { input } = this.#take(requestId, true);
    this.#respond(requestId, { behavior: "allow", updatedInput: { ...input, answers } });
    this.options.onEvent({ type: "questionClosed", requestId, answers });
  }

  dismissQuestions(requestId: string): void {
    this.#take(requestId, true);
    this.#respond(requestId, { behavior: "deny", message: "The user dismissed the questions without an answer." });
    this.options.onEvent({ type: "questionClosed", requestId });
  }

  decidePermission(requestId: string, decision: PermissionDecision): void {
    const { input } = this.#take(requestId, false);
    this.#respond(requestId, decision.allow
      ? { behavior: "allow", updatedInput: input, updatedPermissions: decision.suggestions ?? [] }
      : { behavior: "deny", message: decision.message ?? "The user declined this tool call." });
    this.options.onEvent({ type: "permissionClosed", requestId, allowed: decision.allow });
  }

  /** Ends a running turn and the process, or only leaves a session of an editor; the conversation stays saved. */
  close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close(): Promise<void> {
    if (this.#turnRuns && this.#exitDetails === undefined && !this.isJoined) {
      await Promise.race([this.#process.request({ subtype: "interrupt" }).catch(() => {}), delay(CANCEL_TIMEOUT_MS, undefined, { ref: false })]);
    }
    await this.#process.stop();
  }

  async #start({ folder, resume, model, permissionMode, claudePath, environment = process.env }: SessionOptions): Promise<void> {
    const program = await findClaude(claudePath, environment);
    await assertFolder(folder);
    const conversation = resume === undefined ? [] : await readConversation(resume, environment);
    this.#process = new ClaudeProcess({
      program,
      args: [
        ...STREAM_OPTIONS,
        ...resume === undefined ? ["--session-id", this.#id] : ["--resume", resume],
        ...model === undefined ? [] : ["--model", model],
        ...permissionMode === undefined ? [] : ["--permission-mode", permissionMode],
      ],
      folder,
      environment: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1", ...environment },
      onMessage: (message) => this.#receive(message),
      onExit: (details) => this.#exit(details),
    });
    this.#capabilities = capabilitiesFrom(await this.#initialize());
    this.#reader = new EventReader(this.#id, this.#capabilities.permissionMode, lastOf(conversation, "todoList")?.items);
    this.#setTitle(lastOf(conversation, "title")?.title);
  }

  async #join(socket: string): Promise<void> {
    const { connection, joined } = await RelayConnection.open(socket);
    this.#process = connection;
    this.#capabilities = capabilitiesFrom(joined.capabilities);
    const live = joined.turn.length === 0 ? undefined : { after: joined.after, messageIds: new Set(joined.turn.flatMap(({ uuid }) => textFrom(uuid) ?? [])) };
    const conversation = await readConversation(this.#id, this.options.environment, live).catch(async (cause: unknown) => {
      // A new session has no file before its first message.
      if (cause instanceof ClaudeError && cause.code === "session-not-found") return [];
      await connection.stop();
      throw cause;
    });
    this.#title = lastOf(conversation, "title")?.title;
    for (const event of conversation) this.options.onEvent(event);
    this.#reader = new EventReader(this.#id, this.#capabilities.permissionMode, lastOf(conversation, "todoList")?.items);
    for (const message of [...joined.turn, ...joined.requests]) this.#receive(message);
    connection.listen({ onMessage: (message) => this.#receive(message), onExit: (details) => this.#exit(details) });
  }

  async #initialize(): Promise<JsonObject> {
    const timer = new AbortController();
    const timeout = delay(START_TIMEOUT_MS, undefined, { signal: timer.signal }).then(() => {
      throw new ClaudeError("start-failed", `Claude Code did not answer within ${START_TIMEOUT_MS / 1000} seconds after the start.`);
    });
    try {
      const response = await Promise.race([this.#process.request({ subtype: "initialize" }), timeout]);
      await this.#process.request({ subtype: "set_max_thinking_tokens", thinking_display: "summarized" }).catch((error: ClaudeError) => {
        if (error.code !== "refused") throw error;
      });
      return response;
    } catch (error) {
      await this.#process.stop();
      throw error instanceof ClaudeError && error.code === "stopped" ? startError(this.#startFailure, this.#exitDetails ?? "") : error;
    } finally {
      timer.abort();
      timeout.catch(() => {});
    }
  }

  #setTitle(title: string | undefined): void {
    if (title === undefined || title === this.#title) return;
    this.#title = title;
    this.options.onEvent({ type: "title", title });
  }

  async #updateTitle(): Promise<void> {
    const id = this.#id;
    const title = await readTitle(id, this.options.environment ?? process.env);
    if (id === this.#id && !this.#closing && this.#exitDetails === undefined) this.#setTitle(title);
  }

  #receive(message: JsonObject): void {
    if (message.type === "control_request") this.#ask(textFrom(message.request_id) ?? "", objectFrom(message.request));
    else if (message.type === "control_cancel_request") this.#withdraw(textFrom(message.request_id) ?? "");
    else if (message.type === "relay_answered") this.#closeAnswered(textFrom(message.request_id) ?? "", objectFrom(message.response));
    else if (message.subtype === "background_tasks_changed") this.#backgroundTasks = objectsFrom(message.tasks).length;
    else if (this.#reader) for (const event of this.#reader.read(message)) this.#report(event);
    else if (message.type === "result") this.#startFailure = message;
  }

  /** Somebody answered the request in the editor. */
  #closeAnswered(requestId: string, response: JsonObject): void {
    const request = this.#requests.get(requestId);
    if (!request) return;
    this.#requests.delete(requestId);
    const allowed = response.behavior === "allow";
    const answers = allowed ? answersFrom(objectFrom(response.updatedInput).answers) : undefined;
    this.options.onEvent(request.isQuestion ? { type: "questionClosed", requestId, ...answers ? { answers } : {} } : { type: "permissionClosed", requestId, allowed });
  }

  #report(event: ClaudeEvent): void {
    if (event.type === "turnStarted") this.#turnRuns = true;
    if (event.type === "userMessage") this.#unconfirmed.delete(event.id);
    if (event.type === "turnEnded") this.#turnRuns = false;
    if (event.type === "sessionReplaced") {
      this.#id = event.sessionId;
      this.#title = undefined;
    }
    this.options.onEvent(event);
    if (event.type === "turnEnded") void this.#updateTitle();
  }

  #ask(requestId: string, request: JsonObject): void {
    if (request.subtype !== "can_use_tool") {
      this.#process.send({ type: "control_response", response: { subtype: "error", request_id: requestId, error: "This client does not support the request." } });
      return;
    }
    const isQuestion = request.tool_name === QUESTION_TOOL;
    const input = objectFrom(request.input);
    this.#requests.set(requestId, { isQuestion, input });
    this.options.onEvent(isQuestion
      ? { type: "questionAsked", requestId, toolCallId: textFrom(request.tool_use_id) ?? "", questions: questionsFrom(input) }
      : permissionEvent(requestId, request));
  }

  #withdraw(requestId: string): void {
    const request = this.#requests.get(requestId);
    if (!request) return;
    this.#requests.delete(requestId);
    this.options.onEvent(request.isQuestion ? { type: "questionClosed", requestId } : { type: "permissionClosed", requestId, allowed: false });
  }

  #take(requestId: string, isQuestion: boolean): OpenRequest {
    const request = this.#requests.get(requestId);
    if (request?.isQuestion !== isQuestion) throw new ClaudeError("request-closed", "This request is no longer open.");
    this.#requests.delete(requestId);
    return request;
  }

  #respond(requestId: string, response: JsonObject): void {
    this.#process.send({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
  }

  #assertOpen(): void {
    if (this.#exitDetails !== undefined || this.#closing) throw new ClaudeError("stopped", "This Claude Code session is closed. Open it again to continue.");
  }

  async #request(request: JsonObject): Promise<void> {
    this.#assertOpen();
    await this.#process.request(request);
  }

  #exit(details: string): void {
    this.#exitDetails = details;
    if (!this.#reader) return;
    const error = this.#closing || this.isJoined ? undefined : new ClaudeError("stopped", `Claude Code stopped unexpectedly (${details}). Open the session again to continue.`);
    const lost = !this.#closing && this.isJoined && this.#unconfirmed.size > 0
      ? new ClaudeError("stopped", "The editor closed the session before Claude Code took this message. Send it again to continue here.")
      : error;
    for (const requestId of this.#requests.keys()) this.#withdraw(requestId);
    if (this.#turnRuns) this.#report(lost ? { type: "turnEnded", outcome: "failed", error: lost } : { type: "turnEnded", outcome: "cancelled" });
    this.options.onEvent({ type: "closed", ...error ? { error } : {} });
  }
}

/** What the installed Claude Code offers in a folder, asked without a session or a prompt. */
export const readCapabilities = async (options: ClaudeOptions): Promise<Capabilities> => {
  const session = await ClaudeSession.open({ ...options, onEvent: () => {} });
  await session.close();
  return session.capabilities;
};
