import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parseChatAttachments, type ChatAttachment, type ChatAttachmentInput, type ChatStartupStatus } from "@schlenkr/quassel/events";
import type { RunChatEvent as ChatEvent } from "../chat-context.js";
import { estimateContextUsage } from "@ragents/agent";
import { attachmentContentPath, type ChatContextUsage } from "../api/contracts.js";
import type { ChatSessionLike, ChatUser, RunScriptListing, ScriptStartRequest, StartedScript } from "../chat-handler.js";
import {
  addressOf,
  attachmentInputKind,
  DomainError,
  eventSubjectOf,
  isThinkingLevel,
  notShared,
  PluginStateProjection,
  resolveExecution,
  type JournalEvent,
  type JsonValue,
  type PublicStartEntry,
  type RegisteredStartOption,
  type RunScriptPackage,
  type RunSharing,
  type RunView,
  type SessionStartedContext,
  type StartOptionContext,
  type AgentExecution,
  type ModelSelection,
} from "@ragents/engine";
import type { ActivatedActorProgram, ActorProgramsService } from "../plugin-support/actor-programs/service.js";
import { checkedParameters, type ScriptParameters } from "../plugin-support/actor-programs/script-parameters.js";
import { awaitWithSignal, sharedPreparation } from "../plugin-support/await-with-signal.js";
import { modelLabel } from "../plugin-support/model-aliases.js";
import type { StartOptionState } from "../plugin-support/start-options-contract.js";
import type { Engine } from "./engine.js";
import { productAgent, type ProductAgent, type ProductRuntimePolicy } from "./product-runtime.js";
import { modelStartOptionId, startOptionScope, storedModel, storedStartOption, storedThinking } from "./start-option-state.js";
import { chatAgentSpawnSettings, chatModelSelection, isChatAgent, selectedAgentTools, storedModelChoice } from "./chat-agent.js";
import { chatEventsOf, chatHistoryOf, type ChatProjectionScope } from "./chat-projection.js";
import { ChatTextPositions } from "./chat-text-positions.js";
import type { GlobalChatPolicy } from "./global-chat.js";
import { actorChatHistoryOf, type ActorConversations } from "./actor-chat-history.js";

const STAMPED_KINDS = new Set<ChatEvent["kind"]>(["user", "text", "thinking", "tool", "system", "action", "plugin"]);

type LiveTurn = {
  emitProgress: boolean;
  text: boolean;
  thinking: boolean;
  tools: Set<string>;
  toolResults: Set<string>;
};

const liveTurn = (emitProgress: boolean): LiveTurn => ({
  emitProgress,
  text: false,
  thinking: false,
  tools: new Set(),
  toolResults: new Set(),
});


const primaryActorOf = (view: RunView) => view.primaryActorId
  ? view.actors.find((actor) => actor.id === view.primaryActorId && actor.kind !== "human")
  : undefined;

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

const userIdOf = (user: ChatUser | undefined): string | null => user?.id ?? null;

/** Who starts a run, through which template, and which start options it fixes. */
interface StartChoice {
  readonly agent?: string | false;
  readonly userId: string | null;
  readonly entry: SessionStartedContext["startEntry"];
  readonly fixed: ReadonlyMap<string, JsonValue>;
}

/** A start without a template fixes nothing. */
const freeChoice = (userId: string | null, agent?: string | false): StartChoice => ({ agent, userId, entry: null, fixed: new Map() });

/** A script template together with the package the host installs when it is clicked. */
export type RunScriptStart = RunScriptPackage & { entry: PublicStartEntry };

export type RunScriptPrograms = Pick<ActorProgramsService, "scriptParameters" | "installScript" | "enqueueStart" | "isScriptActor">;

export interface RunChatSessionOptions {
  engine: Engine;
  id: string;
  product: Pick<ProductRuntimePolicy, "agents" | "defaultAgent" | "runTitle" | "ownerHandle" | "ownerDisplayName">;
  initialTitle?: string;
  toolNames?: readonly string[];
  globalAgent?: { name: string; label: string };
  modelSelection?: () => ModelSelection;
  inputContext?: GlobalChatPolicy["inputContext"];
  assertUsable: (id: string) => void;
  prepare: (id: string, emitSystem: (text: string) => void, signal?: AbortSignal) => Promise<void>;
  prepareWorkspace: (id: string, emitSystem: (text: string) => void, signal?: AbortSignal) => Promise<void>;
  /** After the first actor is set up in the prepared workspace, before any actor gets input. */
  started: (id: string, startEntry: SessionStartedContext["startEntry"], signal?: AbortSignal) => Promise<void>;
  scriptEntryFor: (entryId: string) => RunScriptStart | undefined;
  startEntryFor: (entryId: string) => PublicStartEntry | undefined;
  actorPrograms: RunScriptPrograms;
}

export class RunChatSession implements ChatSessionLike {
  readonly id: string;
  readonly #engine: Engine;
  readonly #product: RunChatSessionOptions["product"];
  readonly #initialTitle: string | undefined;
  readonly #toolNames: readonly string[] | null;
  readonly #globalAgent: RunChatSessionOptions["globalAgent"];
  readonly #modelSelection: (() => ModelSelection) | undefined;
  readonly #inputContext: GlobalChatPolicy["inputContext"];
  readonly #assertUsable: (id: string) => void;
  readonly #prepare: (id: string, emitSystem: (text: string) => void, signal?: AbortSignal) => Promise<void>;
  readonly #prepareWorkspace: (id: string, emitSystem: (text: string) => void, signal?: AbortSignal) => Promise<void>;
  readonly #started: (id: string, startEntry: SessionStartedContext["startEntry"], signal?: AbortSignal) => Promise<void>;
  readonly #scriptEntryFor: (entryId: string) => RunScriptStart | undefined;
  readonly #startEntryFor: (entryId: string) => PublicStartEntry | undefined;
  readonly #actorPrograms: RunScriptPrograms;
  readonly #events: ChatEvent[] = [];
  readonly #listeners = new Set<(event: ChatEvent) => void>();
  readonly #liveTurns = new Map<string, LiveTurn>();
  readonly #journalFinishedTurns = new Set<string>();
  readonly #pendingSends = new Set<Promise<void>>();
  readonly #startValues = new Map<string, JsonValue>();
  /** Before the start, per signed-in user, whom the run is to be shared with; whoever creates the run brings their own. */
  readonly #pendingSharing = new Map<string, RunSharing>();
  #primaryActorId: string | undefined;
  #activeLiveTurnId: string | undefined;
  #starting: Promise<void> | undefined;
  #startingPreparation: ReturnType<typeof sharedPreparation<void>> | undefined;
  /** Actors may exist before sessionStarted finishes; retries must finish that readiness before accepting input. */
  #initialStartup: {
    entry: SessionStartedContext["startEntry"];
    script?: {entryId: string; installed: ActivatedActorProgram};
  } | undefined;
  #scriptQueue: Promise<unknown> = Promise.resolve();
  readonly #scriptStarts = new Set<AbortController>();
  readonly #messagePreparations = new Set<AbortController>();
  #startup: ChatStartupStatus | undefined;
  #startCancellation: AbortController | undefined;
  #unsubscribeJournal: (() => void) | undefined;
  #unsubscribeLive: (() => void) | undefined;
  #running = false;
  #disposed = false;
  #textPositions = new ChatTextPositions();
  #pluginStates = new PluginStateProjection();

  constructor(options: RunChatSessionOptions) {
    this.id = options.id;
    this.#engine = options.engine;
    this.#product = options.product;
    this.#initialTitle = options.initialTitle;
    this.#toolNames = options.toolNames ?? null;
    this.#globalAgent = options.globalAgent;
    this.#modelSelection = options.modelSelection;
    this.#inputContext = options.inputContext;
    this.#assertUsable = options.assertUsable;
    this.#prepare = options.prepare;
    this.#prepareWorkspace = options.prepareWorkspace;
    this.#started = options.started;
    this.#scriptEntryFor = options.scriptEntryFor;
    this.#startEntryFor = options.startEntryFor;
    this.#actorPrograms = options.actorPrograms;
  }

  get running(): boolean {
    return this.#running;
  }

  get started(): boolean {
    return this.#primaryActorId !== undefined || this.#starting !== undefined;
  }

  get startLocked(): boolean {
    return this.#engine.journal.hasRun(this.id);
  }

  startOptions(userId: string | null, entryId?: string): readonly StartOptionState[] {
    const fixed = entryId === undefined ? undefined : this.#skillEntry(entryId).fixedStartOptions;
    const context = this.#startContext(userId, undefined, fixed);
    return this.#engine.startOptions.entries().map((entry) => this.#startOptionState(entry, context));
  }

  /** Before the start the run remembers the choice; afterwards it writes a changeable option to the journal. */
  async selectStartOption(optionId: string, value: unknown, userId: string | null, agent?: string | false): Promise<StartOptionState> {
    const entry = this.#engine.startOptions.entry(optionId);
    if (!entry) throw new DomainError("option-unknown", `The start option ${optionId} is not registered.`, 404);
    if (!entry.option.selectable()) {
      throw new DomainError("option-not-selectable", `The start option ${optionId} is fixed by configuration.`, 409);
    }
    if (this.startLocked && !entry.option.changeable) {
      throw new DomainError("option-locked", "The run is already running, the start options are fixed.", 409);
    }
    const accepted = this.#engine.startOptions.accept(optionId, value, this.#startContext(userId, agent));
    if (!this.startLocked) {
      this.#startValues.set(optionId, accepted);
      return this.#startOptionState(entry, this.#startContext(userId, agent));
    }
    if (!isDeepStrictEqual(storedStartOption(this.#engine.journal.stateOf(this.id), optionId), accepted)) {
      if (optionId === modelStartOptionId) await this.#assertAgentCanRead(accepted as { model?: string; thinking?: string });
      const state = this.#engine.runtime.state(this.id);
      this.#engine.runtime.replacePluginState(
        { actorId: state.ownerId, commandId: `start-option:${optionId}:${this.id}:${this.#engine.runtime.view(this.id).revision}` },
        this.id,
        { pluginId: optionId, scope: startOptionScope, state: accepted },
      );
    }
    await entry.option.changed?.(accepted, this.#startContext(userId, agent));
    return this.#startOptionState(entry, this.#startContext(userId, agent));
  }

  /** The sharing this user chose before the start; nobody until they choose. */
  sharingBeforeStart(userId: string): RunSharing {
    if (this.startLocked) throw new DomainError("run-started", "The run is already created; its sharing is in the journal.", 409);
    return this.#pendingSharing.get(userId) ?? notShared();
  }

  /** Kept until the start; the run takes over only the sharing of the user who creates it. */
  shareBeforeStart(userId: string, sharing: RunSharing): void {
    if (this.startLocked) throw new DomainError("run-started", "The run is already created; its sharing is in the journal.", 409);
    this.#pendingSharing.set(userId, sharing);
  }

  /** Another model must be able to read the attachments the starting agent's conversation already contains. */
  async #assertAgentCanRead(choice: { model?: string; thinking?: string }): Promise<void> {
    const primary = this.#engine.runtime.select(this.id, (state) => [...state.actors.values()].find((actor) =>
      actor.kind === "agent" && isChatAgent(state, actor.id) && actor.lifecycle.kind !== "stopped"));
    if (primary?.kind !== "agent" || primary.execution.driver.kind !== "agent") return;
    const { provider, model } = chatModelSelection(this.#engine.catalog, primary.definition ?? this.#product.defaultAgent,
      { model: choice.model, thinking: choice.thinking }, primary.execution.driver.config);
    const view = this.#engine.runtime.view(this.id);
    const attached = new Set(view.inputs.filter((input) => input.actorId === primary.id).flatMap((input) => input.artifactIds));
    const kinds = new Set(view.artifacts.filter((artifact) => attached.has(artifact.id)).map((artifact) => attachmentInputKind(artifact.mediaType)));
    const supported = await this.#engine.inputCapabilities(provider, model);
    const missing = [...kinds].filter((kind) => (kind === "image" || kind === "video" || kind === "file") && !supported.includes(kind));
    if (missing.length > 0) {
      throw new DomainError("model-history-unsupported", `The conversation already contains ${missing.join(", ")} attachments that ${modelLabel(provider, model)} cannot process; choose a suitable model.`, 400);
    }
  }

  #agentName(choice?: string | false): string {
    if (choice) return choice;
    const name = this.#engine.journal.select(this.id, (state) => state.agent
      ?? (state.primaryActorId && isChatAgent(state, state.primaryActorId) ? this.#product.defaultAgent : null));
    return name ?? this.#globalAgent?.name ?? this.#product.defaultAgent;
  }

  #checkAgent(name: string | false | undefined): void {
    if (name === undefined) return;
    if (name !== false) productAgent(this.#product, name);
    if (!this.startLocked && this.#globalAgent && name !== this.#globalAgent.name)
      throw new DomainError("agent-conflict", `The global chat uses the agent ${this.#globalAgent.name}.`, 400);
    if (this.startLocked && this.#engine.journal.select(this.id, (state) => state.agent) !== (name || null))
      throw new DomainError("agent-locked", "The agent a run starts with is fixed at creation.", 409);
  }

  #startContext(userId: string | null, agent?: string | false, fixed?: PublicStartEntry["fixedStartOptions"]): StartOptionContext {
    const context = { runId: this.id, userId, agent: this.#agentName(agent) };
    if (this.startLocked) return context;
    return { ...context, values: { ...Object.fromEntries(this.#startValues), ...fixed } };
  }

  #choiceContext(choice: StartChoice): StartOptionContext {
    return this.#startContext(choice.userId, choice.agent, Object.fromEntries(choice.fixed));
  }

  #startValueOf(entry: RegisteredStartOption, context: StartOptionContext): JsonValue {
    const chosen = this.startLocked
      ? this.#engine.journal.select(this.id, (state) => storedStartOption(state, entry.option.id)) ?? undefined
      : context.values?.[entry.option.id];
    return chosen ?? this.#engine.startOptions.defaultValue(entry.option.id, context);
  }

  /** The one place where a template fixes start options: accepted with the acting user; a different earlier value is an error. */
  #startChoice(entry: PublicStartEntry, userId: string | null, agent?: string | false): StartChoice {
    const state = this.#engine.journal.stateOf(this.id);
    const context = { ...this.#startContext(userId, agent), values: { ...Object.fromEntries(this.#startValues), ...entry.fixedStartOptions } };
    const fixed = new Map(Object.entries(entry.fixedStartOptions ?? {}).map(([optionId, value]) => {
      const accepted = this.#engine.startOptions.accept(optionId, value, context);
      const chosen = this.startLocked ? storedStartOption(state, optionId) : this.#startValues.get(optionId);
      if (chosen !== undefined && !isDeepStrictEqual(chosen, accepted)) {
        throw new DomainError("start-option-fixed", this.startLocked
          ? `The template "${entry.title}" fixes the start option ${optionId} to ${JSON.stringify(accepted)}, but this run already has a different value there: ${JSON.stringify(chosen)}.`
          : `The template "${entry.title}" fixes the start option ${optionId}, but a different value is chosen. Undo the choice or start without this template.`, 409);
      }
      return [optionId, accepted] as const;
    }));
    return { agent, userId, entry: { id: entry.id, action: entry.action, ...(fixed.size > 0 ? { fixedStartOptions: [...fixed.keys()] } : {}) }, fixed };
  }

  #skillEntry(entryId: string): PublicStartEntry {
    const entry = this.#startEntryFor(entryId);
    if (!entry || entry.action !== "skill") throw new DomainError("entry-unknown", `The template ${entryId} is not a skill template of this profile.`, 404);
    return entry;
  }

  #startOptionState(entry: RegisteredStartOption, context: StartOptionContext): StartOptionState {
    const chosen = !this.startLocked && this.#startValues.has(entry.option.id);
    const value = chosen ? this.#startValues.get(entry.option.id)! : this.#startValueOf(entry, context);
    return {
      id: entry.option.id,
      owner: entry.owner,
      value,
      presentation: entry.option.describe(value, context),
      selectable: entry.option.selectable(),
      locked: this.startLocked && !entry.option.changeable,
      chosen,
    };
  }

  attach(): boolean {
    const state = this.#engine.journal.stateOf(this.id);
    if (!state) return false;
    this.#subscribeJournal();
    const primaryActor = primaryActorOf(this.#engine.runtime.view(this.id));
    if (!primaryActor) {
      this.#clearPrimaryActor();
      return false;
    }
    this.#bind(primaryActor.id);
    return true;
  }

  subscribe(listener: (event: ChatEvent) => void): () => void {
    listener({ kind: "reset", conversationId: this.#textPositions.conversationId });
    for (const event of this.#events) listener(event);
    listener(this.#statusEvent());
    listener({ kind: "replay-end", conversationId: this.#textPositions.conversationId });
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** With a skill template, the message starts a new run through it, with the start options it fixes. */
  send(text: string, attachments?: ChatAttachmentInput[], userLocation?: unknown, user?: ChatUser, entryId?: string, signal?: AbortSignal, agent?: string): Promise<void> {
    return this.#track(() => this.#send(text, attachments, undefined, userLocation, user, entryId, signal, agent), false);
  }

  async sendAndWait(text: string, user?: ChatUser, signal?: AbortSignal, agent?: string): Promise<void> {
    await this.send(text, undefined, undefined, user, undefined, signal, agent);
  }

  sendToActor(actorId: string, text: string, attachments?: ChatAttachmentInput[], user?: ChatUser, signal?: AbortSignal): Promise<void> {
    return this.#track(() => this.#send(text, attachments, actorId, undefined, user, undefined, signal), false);
  }

  actorConversations(): ActorConversations {
    this.#assertUsable(this.id);
    if (!this.#engine.journal.hasRun(this.id)) throw new DomainError("run-not-found", "The run does not exist.", 404);
    return actorChatHistoryOf(this.#engine.runtime.view(this.id), this.#engine.runtime.events(this.id));
  }

  async contextUsage(reference: string, userId: string | null): Promise<ChatContextUsage | null> {
    this.#assertUsable(this.id);
    const execution = this.#executionFor(reference, freeChoice(userId));
    if (execution.driver.kind !== "agent") return null;
    const { provider, model } = execution.driver.config;
    const targetId = reference === "primary" ? undefined : this.#targetActor(reference).id;
    const actorId = targetId ?? this.#engine.journal.select(this.id, (state) => state.primaryActorId);
    const entries = actorId ? this.#engine.runtime.modelContext(this.id, actorId).entries : [];
    const usage = estimateContextUsage(entries);
    const limits = await this.#engine.contextLimits(provider, model);
    return { ...limits, tokens: usage.tokens, estimated: usage.lastUsageIndex === null || usage.trailingTokens > 0 };
  }

  capabilities(actor: string, userId: string | null): Promise<{ input: string[]; model: string }> {
    return this.#capabilitiesFor(actor, freeChoice(userId));
  }

  async #capabilitiesFor(actor: string, choice: StartChoice): Promise<{ input: string[]; model: string }> {
    const execution = this.#executionFor(actor, choice);
    if (execution.driver.kind === "script") return { input: [], model: "TypeScript" };
    if (execution.driver.kind !== "agent") return { input: ["text"], model: execution.driver.kind };
    const { provider, model } = execution.driver.config;
    return { input: [...await this.#engine.inputCapabilities(provider, model)], model: modelLabel(provider, model) };
  }

  attachment(artifactId: string): { attachment: ChatAttachment; content: Uint8Array } {
    this.#assertUsable(this.id);
    const state = this.#engine.runtime.state(this.id);
    const { artifact, content } = this.#engine.runtime.artifactContent(this.id, artifactId, state.ownerId);
    return { attachment: this.#attachmentInfo(artifact), content };
  }

  /** Starts a run script, in a new run or as an embeddable one in a running run; refused parameters and options go to the caller, later errors to the chat. */
  async start(entryId: string, request: ScriptStartRequest, user?: ChatUser): Promise<void> {
    const found = this.#scriptEntry(entryId);
    this.#scriptAgent(found, request);
    this.#assertOptionsBeforeStart(request);
    await this.#checkedParameters(found, request);
    void this.#track(() => this.#start(entryId, request, user));
  }

  /** startedBy is the actor that receives the script's result; without it, the owner. */
  async startAndWait(entryId: string, request: ScriptStartRequest, user?: ChatUser, startedBy?: string, signal?: AbortSignal): Promise<StartedScript> {
    return this.#track(() => this.#start(entryId, request, user, startedBy, signal));
  }

  /** The script templates among these entries, and whether each can start in this run now. */
  async runScripts(entries: readonly PublicStartEntry[], userId: string | null, signal?: AbortSignal): Promise<RunScriptListing[]> {
    const started = this.#runStarted();
    const listed = entries.flatMap((entry) => {
      const found = entry.listed === false ? undefined : this.#scriptEntryFor(entry.id);
      return found ? [{ entry, found }] : [];
    });
    return Promise.all(listed.map(async ({ entry, found }) => {
      const reason = !started ? undefined
        : !found.embeddable ? "It starts only a new run; its RUN.md does not set embeddable: true."
        : this.#optionConflict(found.entry, userId);
      const parameters = await this.#parametersOf(found, signal);
      return { id: entry.id, title: entry.title, description: entry.description, parameters, available: reason === undefined, ...(reason ? { reason } : {}) };
    }));
  }

  /** The parameters a script template declares; the web asks before it starts one, to know whether a form is needed. */
  async scriptParameters(entryId: string, signal?: AbortSignal): Promise<ScriptParameters> {
    return this.#parametersOf(this.#scriptEntry(entryId), signal);
  }

  #scriptEntry(entryId: string): RunScriptStart {
    const found = this.#scriptEntryFor(entryId);
    if (!found) throw new DomainError("entry-unknown", `The template ${entryId} is not a script template of this profile.`, 404);
    return found;
  }

  #parametersOf(found: RunScriptStart, signal?: AbortSignal): Promise<ScriptParameters> {
    return this.#actorPrograms.scriptParameters({ entryId: found.entry.id, files: found.files }, signal);
  }

  /** The checked parameters of a start; a refused value changes nothing. */
  async #checkedParameters(found: RunScriptStart, request: ScriptStartRequest, signal?: AbortSignal): Promise<Readonly<Record<string, JsonValue>>> {
    return checkedParameters(await this.#parametersOf(found, signal), request.parameters, found.entry.id);
  }

  #assertOptionsBeforeStart(request: ScriptStartRequest): void {
    if (Object.keys(request.options ?? {}).length > 0 && this.#runStarted()) throw new DomainError("option-locked", "Start options apply only to a new run; this run is already running.", 409);
  }

  /** Start options chosen together with a start apply only before the run starts, like a separate choice; a refused one leaves the earlier choices as they were. */
  async #chooseOptions(request: ScriptStartRequest, userId: string | null, agent?: string | false): Promise<void> {
    this.#assertOptionsBeforeStart(request);
    const before = new Map(this.#startValues);
    try {
      for (const [optionId, value] of Object.entries(request.options ?? {})) await this.selectStartOption(optionId, value, userId, agent);
    } catch (error) {
      this.#startValues.clear();
      for (const [optionId, value] of before) this.#startValues.set(optionId, value);
      throw error;
    }
  }

  #optionConflict(entry: PublicStartEntry, userId: string | null): string | undefined {
    try {
      this.#startChoice(entry, userId);
      return undefined;
    } catch (error) {
      return messageOf(error);
    }
  }

  async startPackageAndWait(script: RunScriptStart, request: ScriptStartRequest, user?: ChatUser, signal?: AbortSignal): Promise<StartedScript> {
    return this.#track(() => this.#startPackage(() => script, request, user, undefined, signal));
  }

  #track<T>(work: () => Promise<T>, reportError = true): Promise<T> {
    if (this.#disposed) throw new Error("The run was deleted");
    this.#assertUsable(this.id);
    const operation = work();
    const tracked = operation.then(() => undefined, (error: unknown) => {
      if (reportError && !this.#disposed) this.#emit({ kind: "system", tone: "error", text: `Error: ${messageOf(error)}` });
    });
    this.#pendingSends.add(tracked);
    void tracked.then(
      () => this.#pendingSends.delete(tracked),
      () => this.#pendingSends.delete(tracked),
    );
    return operation;
  }

  abortStart(): void {
    for (const controller of this.#messagePreparations) controller.abort(new DomainError("run-input-aborted", "The message was cancelled by the operator.", 409));
    this.#startingPreparation?.cancel(new DomainError("run-start-aborted", "The start was cancelled by the operator.", 409));
    if (this.#startCancellation && !this.#startCancellation.signal.aborted) {
      const message = "The start was cancelled by the operator.";
      this.#startCancellation.abort(new DomainError("run-start-aborted", message, 409));
      if (this.#startup?.status === "preparing") this.#setStartup({ status: "failed", message });
    }
    for (const controller of this.#scriptStarts) controller.abort(new DomainError("run-start-aborted", "The start was cancelled by the operator.", 409));
  }

  async stop(): Promise<void> {
    this.#assertUsable(this.id);
    return this.#track(() => this.#stop(), false);
  }

  async #stop(): Promise<void> {
    try {
      if (this.#engine.journal.hasRun(this.id)) {
        await this.#engine.stopRun(this.id, {
          commandId: `run-stop:${randomUUID()}`,
          reason: "Stopped by the operator",
        });
      } else {
        this.abortStart();
      }
    } finally {
      this.#liveTurns.clear();
      this.#journalFinishedTurns.clear();
      this.#activeLiveTurnId = undefined;
      if (this.#running) {
        this.#running = false;
        this.#emit({ kind: "turn-done" });
        this.#fanout(this.#statusEvent());
      }
    }
  }

  postExtension(event: { pluginId: string; type: string; payload?: unknown }): void {
    if (this.#disposed) throw new Error("The run was deleted");
    this.#emit({ kind: "plugin", ...event });
  }

  ensureStarted(user?: ChatUser, signal?: AbortSignal): Promise<string> {
    return this.#track(() => this.#ensureRun(user, freeChoice(userIdOf(user)), signal), false);
  }

  async resetConversation(key: string, oldActorId: string | null): Promise<void> {
    const runtime = this.#engine.runtime;
    const state = runtime.state(this.id);
    const context = (step: string) => ({ actorId: state.ownerId, commandId: `conversation-reset:${key}:${step}` });
    const oldActor = oldActorId ? state.actors.get(oldActorId) : undefined;
    const interruption = oldActorId ? this.#engine.scheduler.interruptTurn(this.id, oldActorId, {
      context: context("interrupt"), reason: "Coordinator conversation reset.",
    }) : Promise.resolve();
    if (oldActor && oldActor.kind !== "human" && oldActor.lifecycle.kind !== "stopped")
      runtime.stopActors(context("stop"), this.id, [oldActor.id], "Coordinator conversation reset.");
    await interruption;
    if (oldActorId && this.#engine.scheduler.isRunning(this.id, oldActorId)) throw new DomainError("turn-cleanup-pending", "The interrupted turn is still cleaning up.", 409);
    await this.settle();
    const spawnId = context("spawn").commandId;
    const spawned = () => runtime.events(this.id).find((event) => event.type === "agent.spawned" && event.commandId === spawnId);
    if (!spawned()) runtime.spawnAgent(context("spawn"), this.id, await this.#spawnSettings(freeChoice(state.ownerUserId)));
    const event = spawned();
    if (event?.type !== "agent.spawned") throw new Error("The replacement coordinator is missing.");
    runtime.selectPrimaryActor(context("primary"), this.id, event.payload.agentId);
    this.#bind(event.payload.agentId);
  }

  dispose(): void {
    this.#disposed = true;
    this.#startCancellation?.abort(new Error("The run was deleted"));
    this.#startCancellation = undefined;
    for (const controller of this.#scriptStarts) controller.abort(new Error("The run was deleted"));
    for (const controller of this.#messagePreparations) controller.abort(new Error("The run was deleted"));
    this.#startup = undefined;
    this.#unsubscribeJournal?.();
    this.#unsubscribeLive?.();
    this.#unsubscribeJournal = undefined;
    this.#unsubscribeLive = undefined;
    this.#listeners.clear();
  }

  async drain(): Promise<void> {
    this.dispose();
    await this.settle();
  }

  /** Waits for every send and start in flight without giving the session up. */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.#pendingSends]);
  }

  #emitSystem(): (text: string) => void {
    return (system) => this.#emit({ kind: "system", text: system });
  }

  async #send(text: string, supplied?: ChatAttachmentInput[], target?: string, userLocation?: unknown, user?: ChatUser, entryId?: string, signal?: AbortSignal, agent?: string): Promise<void> {
    const cancellation = new AbortController();
    const combined = signal ? AbortSignal.any([signal, cancellation.signal]) : cancellation.signal;
    this.#messagePreparations.add(cancellation);
    try {
      await this.#deliver(text, supplied, target, userLocation, user, entryId, combined, agent);
    } finally {
      this.#messagePreparations.delete(cancellation);
    }
  }

  async #deliver(text: string, supplied?: ChatAttachmentInput[], target?: string, userLocation?: unknown, user?: ChatUser, entryId?: string, signal?: AbortSignal, agent?: string): Promise<void> {
    signal?.throwIfAborted();
    if (userLocation !== undefined && !this.#inputContext) throw new DomainError("chat-context-unavailable", "This run does not accept UI context.", 400);
    this.#checkAgent(agent);
    const choice = entryId === undefined ? freeChoice(userIdOf(user), agent) : this.#startChoice(this.#skillEntry(entryId), userIdOf(user), agent);
    const attachments = this.#checkedAttachments(supplied);
    if (!text.trim() && attachments.length === 0) throw new DomainError("empty-message", "Text or attachments are missing", 400);
    const existingTarget = target ?? this.#engine.journal.stateOf(this.id)?.primaryActorId;
    if (existingTarget) this.#assertChatTarget(existingTarget);
    if (attachments.length > 0) await this.#checkAttachmentCapabilities(target ?? "primary", attachments, choice);
    await this.#prepare(this.id, this.#emitSystem(), signal);
    signal?.throwIfAborted();
    this.#assertUsable(this.id);
    if (target && this.#initialStartup) await this.#ensureRun(user, choice, signal);
    const primaryActorId = target ? this.#targetActor(target).id : await this.#ensureRun(user, choice, signal);
    this.#checkAgent(agent);
    this.#assertUsable(this.id);
    this.#assertChatTarget(primaryActorId);
    if (target) await this.#prepareWorkspace(this.id, this.#emitSystem(), signal);
    signal?.throwIfAborted();
    this.#assertUsable(this.id);
    if (attachments.length > 0) await this.#checkAttachmentCapabilities(primaryActorId, attachments, choice);
    const sourceEventIds = !target && this.#inputContext ? await this.#inputContext(this.#engine.runtime, this.id, userLocation) : [];
    this.#assertUsable(this.id);
    signal?.throwIfAborted();
    const state = this.#engine.runtime.state(this.id);
    this.#assertChatTarget(primaryActorId);
    const artifactIds = attachments.map((attachment) => {
      const commandId = `chat-attachment:${randomUUID()}`;
      this.#engine.runtime.publishArtifact({ actorId: state.ownerId, commandId }, this.id, {
        title: attachment.name, mediaType: attachment.mediaType,
        content: Buffer.from(attachment.data, "base64"), previousVersionId: null,
      });
      const event = this.#engine.runtime.events(this.id).find((entry) => entry.commandId === commandId && entry.type === "artifact.published");
      if (!event || event.type !== "artifact.published") throw new Error("The attachment was not stored");
      return event.payload.artifact.id;
    });
    this.#engine.runtime.enqueueInput(
      { actorId: state.ownerId, commandId: `chat:${randomUUID()}` },
      this.id,
      { actorId: primaryActorId, content: text, artifactIds, sourceEventIds, origin: "human", ...user ? { userId: user.id } : {} },
    );
  }

  #checkedAttachments(value: unknown): ChatAttachmentInput[] {
    try {
      const attachments = parseChatAttachments(value);
      for (const attachment of attachments) {
        if (attachmentInputKind(attachment.mediaType) === "text") {
          new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(attachment.data, "base64"));
        }
      }
      return attachments;
    } catch (error) {
      throw new DomainError("invalid-attachment", `Invalid attachment: ${messageOf(error)}`, 400);
    }
  }

  #assertChatTarget(reference: string): void {
    const actor = this.#targetActor(reference);
    if (actor.kind !== "agent" && actor.kind !== "external") {
      throw new DomainError("actor-chat-unsupported", `@${addressOf(actor)} is a TypeScript actor, not a chat partner. Use its mini-app or its documented functions. The message was not queued.`, 400);
    }
  }

  #targetActor(reference: string) {
    const actor = this.#engine.runtime.select(this.id, (state) => [...state.actors.values()].find((entry) => entry.id === reference || `@${addressOf(entry)}` === reference));
    if (!actor || actor.kind === "human" || actor.lifecycle.kind === "stopped") {
      throw new DomainError("actor-unavailable", `The actor ${reference} is not available`, 404);
    }
    return actor;
  }

  #executionFor(reference: string, choice: StartChoice): AgentExecution {
    const id = reference === "primary" ? this.#engine.journal.select(this.id, (state) => state.primaryActorId) : reference;
    if (id) {
      const actor = this.#targetActor(id);
      const execution = actor.execution;
      if (execution.driver.kind !== "agent") return execution;
      const choice = this.#engine.runtime.select(this.id, (state) => isChatAgent(state, actor.id) ? storedModelChoice(state) : null);
      if (!choice || actor.kind !== "agent") return execution;
      const config = this.#modelSelection?.() ?? chatModelSelection(this.#engine.catalog, actor.definition ?? this.#product.defaultAgent, choice, execution.driver.config);
      return { ...execution, driver: { kind: "agent", config } };
    }
    if (reference !== "primary") throw new DomainError("actor-unavailable", "The actor is not available", 404);
    return this.#agentExecution(choice);
  }

  #agentExecution(choice: StartChoice): AgentExecution {
    const choiceInRun = this.#engine.journal.select(this.id, (state) => storedModelChoice(state));
    const selected = this.#engine.startOptions.entry(modelStartOptionId);
    const modelChoice = selected ? this.#startValueOf(selected, this.#choiceContext(choice)) as { model?: string; thinking?: string } : undefined;
    const name = this.#agentName(choice.agent);
    const profile = this.#engine.catalog.profiles().find((profile) => profile.name === name);
    const selectedModel = profile?.driver === "agent" ? this.#modelSelection?.() : undefined;
    const model = selectedModel?.model ?? modelChoice?.model ?? choiceInRun?.model;
    const thinking = selectedModel?.thinking ?? modelChoice?.thinking ?? choiceInRun?.thinking;
    const requestedThinking = !selectedModel && profile?.driver === "agent" && thinking === profile.thinking ? undefined : thinking;
    const execution = resolveExecution(this.#engine.catalog, {
      profile: name,
      ...(selectedModel ? { provider: selectedModel.provider } : {}),
      ...(model ? { model } : {}),
      ...(isThinkingLevel(requestedThinking) ? { thinking: requestedThinking } : {}),
    }, name, this.#engine.catalog.modelList);
    return execution;
  }

  preparationSelection(userId: string | null): ModelSelection {
    this.#assertUsable(this.id);
    if (this.#disposed || this.started || this.startLocked) {
      throw new DomainError("preparation-unavailable", "Preparation is only possible before the run starts.", 409);
    }
    const execution = this.#agentExecution(freeChoice(userId));
    if (execution.driver.kind !== "agent") throw new DomainError("preparation-model-required", "Preparation requires an agent with a model runtime.", 400);
    return { ...execution.driver.config };
  }

  async #checkAttachmentCapabilities(reference: string, attachments: readonly ChatAttachmentInput[], choice: StartChoice): Promise<void> {
    const execution = this.#executionFor(reference, choice);
    if (execution.driver.kind === "script" || execution.driver.kind === "external") return;
    if (execution.driver.kind !== "agent") throw new DomainError("attachments-unsupported", "Attachments require an actor with a model runtime", 400);
    const { input, model } = await this.#capabilitiesFor(reference, choice);
    const state = this.#engine.journal.stateOf(this.id);
    const id = reference === "primary" ? state?.primaryActorId : reference;
    const toolNames = id ? this.#targetActor(id).toolNames : this.#toolsFor(productAgent(this.#product, this.#agentName(choice.agent)));
    for (const attachment of attachments) {
      const kind = attachmentInputKind(attachment.mediaType);
      if ((kind === "image" || kind === "video" || kind === "file") && !input.includes(kind)) {
        throw new DomainError("attachment-model-unsupported", `The model ${model} does not support ${kind} (${attachment.name}). Inputs: ${input.join(", ")}.`, 400);
      }
      if (kind === "binary" && !["read", "bash"].some((name) =>
        toolNames === null || toolNames.includes(name))) {
        throw new DomainError("attachment-tools-required", `${attachment.name} requires file access, but this actor has neither read nor bash.`, 400);
      }
    }
  }

  #attachmentInfo(artifact: { id: string; title: string; mediaType: string; size: number }): ChatAttachment {
    return { name: artifact.title, mediaType: artifact.mediaType, size: artifact.size,
      url: attachmentContentPath(this.id, artifact.id) };
  }

  async #ensureRun(user: ChatUser | undefined, choice: StartChoice, signal?: AbortSignal): Promise<string> {
    this.#assertUsable(this.id);
    if (this.#startingPreparation) {
      if (this.#startingPreparation.signal.aborted) await awaitWithSignal(this.#startingPreparation.promise.catch(() => undefined), signal);
      else await this.#startingPreparation.wait(signal);
    }
    signal?.throwIfAborted();
    this.#checkAgent(choice.agent);
    const afterStart = this.#syncPrimaryActor();
    if (afterStart && !this.#initialStartup) return afterStart;
    await this.#exclusiveStart((preparationSignal) => this.#startRun(user, choice, preparationSignal), signal);
    signal?.throwIfAborted();
    const primaryActorId = this.#syncPrimaryActor();
    if (!primaryActorId) throw new Error("The run has no primary actor after the start");
    return primaryActorId;
  }

  #exclusiveStart(work: (signal: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (!this.#startingPreparation) {
      const preparation = sharedPreparation(async (preparationSignal) => {
        try { await work(preparationSignal); }
        finally {
          this.#starting = undefined;
          this.#startingPreparation = undefined;
        }
      });
      this.#startingPreparation = preparation;
      this.#starting = preparation.promise;
    }
    return this.#startingPreparation.wait(signal);
  }

  #start(entryId: string, request: ScriptStartRequest, user?: ChatUser, startedBy?: string, signal?: AbortSignal): Promise<StartedScript> {
    return this.#startPackage(() => this.#scriptEntry(entryId), request, user, startedBy, signal);
  }

  #runStarted(): boolean {
    return !this.#initialStartup && this.startLocked && this.#engine.runtime.view(this.id).actors.some((actor) => actor.kind !== "human");
  }

  #scriptAgent(script: RunScriptStart, request: ScriptStartRequest): string | false | undefined {
    if (request.agent !== undefined && script.agent !== undefined && script.agent !== request.agent)
      throw new DomainError("agent-conflict", `The template ${script.entry.id} fixes its starting agent.`, 400);
    const agent = request.agent ?? script.agent;
    this.#checkAgent(this.#runStarted() ? request.agent : agent);
    return agent;
  }

  async #startPackage(resolve: () => RunScriptStart, request: ScriptStartRequest, user?: ChatUser, startedBy?: string, callerSignal?: AbortSignal): Promise<StartedScript> {
    callerSignal?.throwIfAborted();
    if (this.#startingPreparation?.signal.aborted) await awaitWithSignal(this.#startingPreparation.promise.catch(() => undefined), callerSignal);
    const running = this.#runStarted();
    if (!running && this.#starting) throw new DomainError("run-starting", "The run is being started.", 409);
    const found = resolve();
    const agent = this.#scriptAgent(found, request);
    if (running) return this.#startInRun(found, request, user, startedBy, callerSignal);
    const cancellation = new AbortController();
    this.#startCancellation = cancellation;
    let started: StartedScript | undefined;
    const operation = this.#exclusiveStart(async (preparationSignal) => {
      const signal = AbortSignal.any([preparationSignal, cancellation.signal]);
      try {
        signal.throwIfAborted();
        const parameters = await this.#checkedParameters(found, request, signal);
        signal.throwIfAborted();
        await this.#chooseOptions(request, userIdOf(user), agent);
        const choice = this.#startChoice(found.entry, userIdOf(user), agent);
        await this.#prepare(this.id, this.#emitSystem(), signal);
        signal.throwIfAborted();
        this.#assertUsable(this.id);
        started = await this.#startWithScript(found, parameters, signal, user, choice, callerSignal);
        signal.throwIfAborted();
        this.#setStartup(undefined);
      } catch (error) {
        if (!this.#disposed && this.#startCancellation === cancellation) {
          this.#setStartup({ status: "failed", message: messageOf(signal.aborted ? signal.reason : error) });
        }
        throw error;
      } finally {
        if (this.#startCancellation === cancellation) this.#startCancellation = undefined;
      }
    }, callerSignal);
    this.#setStartup({ status: "preparing", message: "Preparing run." });
    await operation;
    if (!started) throw new Error("The run script start ended without a result");
    return started;
  }

  /** Starts in a running run wait for each other; each checks what can refuse it before the run changes, and none touches the primary actor or the startup status. */
  async #startInRun(found: RunScriptStart, request: ScriptStartRequest, user?: ChatUser, startedBy?: string, callerSignal?: AbortSignal): Promise<StartedScript> {
    if (!found.embeddable) {
      throw new DomainError("run-started", `The run is already running; the run script "${found.entry.title}" only starts a new run. A run script starts inside a running run only if its RUN.md sets embeddable: true.`, 409);
    }
    await this.#chooseOptions(request, userIdOf(user));
    const parameters = await this.#checkedParameters(found, request, callerSignal);
    const cancellation = new AbortController();
    this.#scriptStarts.add(cancellation);
    const operation = this.#scriptQueue.then(async () => {
      const signal = callerSignal ? AbortSignal.any([callerSignal, cancellation.signal]) : cancellation.signal;
      signal.throwIfAborted();
      if (this.#starting) await awaitWithSignal(this.#starting.catch(() => undefined), signal);
      signal.throwIfAborted();
      const choice = this.#startChoice(found.entry, userIdOf(user));
      await this.#prepare(this.id, this.#emitSystem(), signal);
      signal.throwIfAborted();
      this.#assertUsable(this.id);
      await this.#prepareWorkspace(this.id, this.#emitSystem(), signal);
      signal.throwIfAborted();
      this.#assertUsable(this.id);
      const installed = await this.#installScript(found, signal, startedBy);
      signal.throwIfAborted();
      this.#assertUsable(this.id);
      return this.#enqueueStart(installed, parameters, choice, true, startedBy);
    });
    this.#scriptQueue = operation.catch(() => undefined);
    try {
      return await operation;
    } finally {
      this.#scriptStarts.delete(cancellation);
    }
  }

  async #startRun(user: ChatUser | undefined, choice: StartChoice, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.#initialStartup) {
      await this.#completeInitialLifecycle(signal);
      signal?.throwIfAborted();
      this.#initialStartup = undefined;
      return;
    }
    this.#createRunIfNeeded(this.#initialTitle ?? this.#product.runTitle, user, choice);
    this.#assertUsable(this.id);
    await this.#prepareWorkspace(this.id, this.#emitSystem(), signal);
    signal?.throwIfAborted();
    this.#assertUsable(this.id);
    await this.#ensureChatActor(choice, signal);
    this.#initialStartup = {entry: choice.entry};
    await this.#completeInitialLifecycle(signal);
    signal?.throwIfAborted();
    this.#initialStartup = undefined;
  }

  async #completeInitialLifecycle(signal?: AbortSignal): Promise<void> {
    if (!this.#initialStartup) throw new Error("The run has no initial lifecycle to complete");
    signal?.throwIfAborted();
    await this.#started(this.id, this.#initialStartup.entry, signal);
    signal?.throwIfAborted();
    this.#assertUsable(this.id);
  }

  async #startWithScript(found: RunScriptStart, parameters: Readonly<Record<string, JsonValue>>, signal: AbortSignal, user: ChatUser | undefined, choice: StartChoice, callerSignal?: AbortSignal): Promise<StartedScript | undefined> {
    const { entry } = found;
    const pending = this.#initialStartup;
    if (pending && pending.script?.entryId !== entry.id) {
      throw new DomainError("run-starting", "The initial lifecycle is incomplete; retry its original start before choosing another template.", 409);
    }
    this.#createRunIfNeeded(this.#initialTitle ?? entry.title, user, choice);
    this.#assertUsable(this.id);
    this.#setStartup({ status: "preparing", message: "Preparing working directory." });
    signal.throwIfAborted();
    await this.#prepareWorkspace(this.id, this.#emitSystem(), signal);
    signal.throwIfAborted();
    this.#assertUsable(this.id);
    this.#setStartup({ status: "preparing", message: "Preparing UI." });
    signal.throwIfAborted();
    const installed = pending?.script?.installed ?? await this.#installScript(found, signal);
    this.#initialStartup = {entry: pending?.entry ?? choice.entry, script: {entryId: entry.id, installed}};
    signal.throwIfAborted();
    this.#assertUsable(this.id);
    if (choice.agent !== false) await this.#ensureChatActor(choice, signal);
    else {
      const state = this.#engine.runtime.state(this.id);
      this.#engine.runtime.selectPrimaryActor({actorId: state.ownerId, commandId: `run-script-primary:${this.id}`}, this.id, installed.actorId);
      this.#bind(installed.actorId);
    }
    await this.#completeInitialLifecycle(signal);
    signal?.throwIfAborted();
    this.#assertUsable(this.id);
    signal.throwIfAborted();
    // Another sender can keep shared readiness alive after this script's caller leaves.
    if (callerSignal?.aborted) {
      this.#initialStartup = undefined;
      return undefined;
    }
    const started = this.#enqueueStart(installed, parameters, choice, false);
    this.#initialStartup = undefined;
    if (choice.agent !== false) this.#emit({ kind: "system", text: `The run script "${entry.title}" runs as @${installed.actorHandle} and sets up the run.` });
    return started;
  }

  /** Every start opens a room of its own, from the room of whoever started it. */
  #installScript(found: RunScriptStart, signal: AbortSignal, startedBy?: string): Promise<ActivatedActorProgram> {
    const { entry, handle, files, programs, sharedPrograms = [] } = found;
    const state = this.#engine.runtime.state(this.id);
    const origin = startedBy === undefined ? null : state.actors.get(startedBy)?.room ?? null;
    return this.#actorPrograms.installScript(
      {actorId: state.ownerId, commandId: `run-script:${this.id}:${handle}:${randomUUID()}`},
      this.id, {entryId: entry.id, handle, files, programs, sharedPrograms}, origin, signal,
    );
  }

  #enqueueStart(installed: ActivatedActorProgram, parameters: Readonly<Record<string, JsonValue>>, choice: StartChoice, embedded: boolean, startedBy?: string): StartedScript {
    const ownerId = this.#engine.runtime.state(this.id).ownerId;
    const context = this.#choiceContext(choice);
    const options = Object.fromEntries(this.#engine.startOptions.entries()
      .map((option) => [option.option.id, this.#startValueOf(option, context)]));
    const { count } = this.#actorPrograms.enqueueStart(
      {actorId: ownerId, commandId: `run-script-input:${this.id}:${installed.name}:${randomUUID()}`},
      this.id, installed.name, {content: JSON.stringify({ parameters, options }), embedded, startedBy: startedBy ?? ownerId},
    );
    return { actorId: installed.actorId, handle: installed.actorHandle, count };
  }

  #createRunIfNeeded(title: string, user: ChatUser | undefined, choice: StartChoice): void {
    this.#assertUsable(this.id);
    const isNewRun = !this.#engine.journal.hasRun(this.id);
    if (isNewRun) {
      const sharing = user ? this.#pendingSharing.get(user.id) : undefined;
      this.#engine.runtime.createRun(
        { commandId: `run:${this.id}` },
        {
          runId: this.id,
          ...(choice.agent === false ? {} : { agent: this.#agentName(choice.agent) }),
          title,
          ownerHandle: user?.id ?? this.#product.ownerHandle,
          ownerDisplayName: user?.label ?? this.#product.ownerDisplayName,
          ...user ? { ownerUserId: user.id } : {},
          initialPluginStates: this.#startupPluginStates(choice),
          ...sharing ? { sharing } : {},
        },
      );
      this.#pendingSharing.clear();
    }

    if (!isNewRun && !this.#engine.runtime.view(this.id).actors.some((actor) => actor.kind !== "human"))
      this.#persistStartupSelections(choice);
  }

  #toolsFor(agent: ProductAgent): readonly string[] | null {
    return selectedAgentTools(this.#toolNames, agent.tools);
  }

  #spawnSettings(choice: StartChoice) {
    const agent = productAgent(this.#product, this.#agentName(choice.agent));
    return chatAgentSpawnSettings(agent, this.#toolsFor(agent), this.#globalAgent?.label ?? agent.label ?? agent.name, this.#agentExecution(choice));
  }

  async #ensureChatActor(choice: StartChoice, signal?: AbortSignal): Promise<void> {
    const state = this.#engine.runtime.state(this.id);
    let primaryActor = primaryActorOf(this.#engine.runtime.view(this.id));
    if (!primaryActor) {
      const current = this.#engine.runtime.view(this.id);
      let chatActor = current.actors.find((actor) =>
        actor.kind === "agent"
        && isChatAgent(state, actor.id)
        && actor.lifecycle.kind !== "stopped");

      if (!chatActor) {
        const spawnCommandId = `chat-agent:${this.id}:${current.revision}`;
        const settings = await this.#spawnSettings(choice);
        signal?.throwIfAborted();
        this.#assertUsable(this.id);
        this.#engine.runtime.spawnAgent({ actorId: state.ownerId, commandId: spawnCommandId }, this.id, settings);
        const spawned = [...this.#engine.runtime.events(this.id)].reverse().find((event) =>
          event.commandId === spawnCommandId && event.type === "agent.spawned");
        if (!spawned || spawned.type !== "agent.spawned")
          throw new Error("The primary actor could not be resolved after spawning");

        chatActor = this.#engine.runtime.view(this.id).actors.find((actor) =>
          actor.id === spawned.payload.agentId && actor.kind === "agent");
      }

      if (!chatActor)
        throw new Error("The starting chat agent could not be resolved");

      const revision = this.#engine.runtime.view(this.id).revision;
      this.#engine.runtime.selectPrimaryActor(
        { actorId: state.ownerId, commandId: `primary:${this.id}:${chatActor.id}:${revision}` },
        this.id,
        chatActor.id,
      );
      primaryActor = primaryActorOf(this.#engine.runtime.view(this.id));
    }

    if (!primaryActor) throw new Error("The primary actor could not be created");
    this.#bind(primaryActor.id);
  }

  #startupPluginStates(choice: StartChoice): readonly { pluginId: string; state: JsonValue }[] {
    const entries = this.#engine.startOptions.entries();
    const selected = this.#choiceContext(choice);
    const values = Object.fromEntries(entries.map((entry) => [entry.option.id, this.#startValueOf(entry, selected)]));
    const context = { ...selected, values };
    return entries.map((entry) => ({
      pluginId: entry.option.id,
      state: choice.fixed.has(entry.option.id) || this.#startValues.has(entry.option.id)
        ? this.#engine.startOptions.accept(entry.option.id, values[entry.option.id]!, context)
        : values[entry.option.id]!,
    }));
  }

  #persistStartupSelections(choice: StartChoice): void {
    const state = this.#engine.runtime.state(this.id);
    const context = this.#choiceContext(choice);
    for (const entry of this.#engine.startOptions.entries()) {
      if (this.#engine.journal.select(this.id, (state) => storedStartOption(state, entry.option.id)) !== undefined) continue;
      this.#engine.runtime.replacePluginState(
        { actorId: state.ownerId, commandId: `start-option:${entry.option.id}:${this.id}` },
        this.id,
        { pluginId: entry.option.id, scope: startOptionScope, state: this.#startValueOf(entry, context) },
      );
    }
  }

  #bind(primaryActorId: string): void {
    if (this.#primaryActorId === primaryActorId) return;
    this.#unsubscribeLive?.();
    this.#liveTurns.clear();
    this.#journalFinishedTurns.clear();
    this.#activeLiveTurnId = undefined;
    this.#primaryActorId = primaryActorId;
    const scope = this.#scope(primaryActorId);
    const primaryActor = this.#engine.runtime.state(this.id).actors.get(primaryActorId);

    if (primaryActor && primaryActor.kind !== "human" && primaryActor.lifecycle.kind === "running") {
      this.#activeLiveTurnId = primaryActor.lifecycle.turnId;
      this.#liveTurns.set(primaryActor.lifecycle.turnId, liveTurn(false));
    }

    this.#events.length = 0;
    this.#textPositions = new ChatTextPositions(scope.conversationId);
    this.#pluginStates = new PluginStateProjection();
    const start = this.#conversationStart(primaryActorId);
    for (const event of this.#engine.runtime.events(this.id).filter((event) => event.sequence < start.sequence)) this.#pluginStates.observe(event);
    this.#events.push(...chatHistoryOf(this.#engine.runtime.events(this.id).filter((event) => event.sequence >= start.sequence), scope, this.#textPositions, this.#pluginStates));
    this.#running = this.#engine.scheduler.isRunning(this.id, primaryActorId);
    this.#subscribeJournal();
    if (this.#listeners.size > 0) {
      this.#fanout({ kind: "reset", ...start.commandId?.startsWith("conversation-reset:") ? { reason: "conversation-reset" as const } : {}, conversationId: this.#textPositions.conversationId });
      for (const event of this.#events) this.#fanout(event);
      this.#fanout(this.#statusEvent());
      this.#fanout({ kind: "replay-end", conversationId: this.#textPositions.conversationId });
    }

    this.#unsubscribeLive = this.#engine.live.subscribe(this.id, primaryActorId, (event) => {
      if (event.kind === "turn-started") {
        this.#activeLiveTurnId = event.turnId;
        this.#liveTurns.set(event.turnId, liveTurn(true));
        this.#running = true;
        this.#fanout(this.#statusEvent());
        return;
      }
      if (event.kind === "turn-finished") {
        this.#liveTurns.delete(event.turnId);
        if (this.#activeLiveTurnId === event.turnId) this.#activeLiveTurnId = undefined;
        this.#running = false;
        if (!this.#journalFinishedTurns.delete(event.turnId)) this.#emit({ kind: "turn-done" });
        this.#fanout(this.#statusEvent());
        return;
      }
      const turn = this.#activeLiveTurnId
        ? this.#liveTurns.get(this.#activeLiveTurnId)
        : undefined;
      if (!turn?.emitProgress) return;
      if (event.kind === "text") turn.text = true;
      if (event.kind === "thinking") turn.thinking = true;
      if (event.kind === "tool") turn.tools.add(event.id);
      if (event.kind === "tool-result") turn.toolResults.add(event.id);
      this.#emit(event.kind === "text"
        ? { ...event, cursor: this.#textPositions.advance(this.#activeLiveTurnId!, event.delta) }
        : event.kind === "tool-result"
        ? { kind: "tool-result", id: event.id, result: event.result, isError: event.isError }
        : event);
    });
  }

  #subscribeJournal(): void {
    if (this.#unsubscribeJournal) return;
    this.#unsubscribeJournal = this.#engine.journal.subscribe((events) => {
      const selected = events.some((event) => event.runId === this.id && event.type === "run.primary-actor-selected");
      const selectedPrimaryActorId = selected
        ? primaryActorOf(this.#engine.runtime.view(this.id))?.id
        : this.#primaryActorId;
      if (selectedPrimaryActorId !== this.#primaryActorId) {
        this.#syncPrimaryActor();
        return;
      }

      for (const event of events) {
        if (event.runId !== this.id) continue;
        const live = this.#isLive(event);
        const cursor = event.actorId !== this.#primaryActorId && (event.type === "model.output.completed" || event.type === "model.output.interrupted") ? undefined : this.#textPositions.observe(event);
        const primaryActorId = this.#primaryActorId;
        if (!primaryActorId) continue;
        if ((event.type === "turn.finished" || event.type === "turn.interrupted")
          && this.#liveTurns.has(event.payload.turnId)
          && this.#engine.runtime.select(this.id, (state) => state.turns.get(event.payload.turnId)?.actorId) === primaryActorId) this.#journalFinishedTurns.add(event.payload.turnId);
        if (live) continue;
        for (const chatEvent of chatEventsOf(event, this.#scope(primaryActorId), cursor, this.#pluginStates)) this.#emit(chatEvent);
      }

      if (events.some((event) =>
        event.runId === this.id
        && event.type === "actor.stopped"
        && event.payload.actorId === this.#primaryActorId)) this.#syncPrimaryActor();
    });
  }

  #syncPrimaryActor(): string | undefined {
    if (!this.#engine.journal.hasRun(this.id)) {
      this.#clearPrimaryActor();
      return undefined;
    }
    const primaryActor = primaryActorOf(this.#engine.runtime.view(this.id));
    if (!primaryActor) {
      this.#clearPrimaryActor();
      return undefined;
    }
    this.#bind(primaryActor.id);
    return primaryActor.id;
  }

  #clearPrimaryActor(): void {
    if (!this.#primaryActorId) return;
    this.#unsubscribeLive?.();
    this.#unsubscribeLive = undefined;
    this.#primaryActorId = undefined;
    this.#liveTurns.clear();
    this.#journalFinishedTurns.clear();
    this.#activeLiveTurnId = undefined;
    if (!this.#running) return;
    this.#running = false;
    this.#emit({ kind: "turn-done" });
    this.#fanout(this.#statusEvent());
  }

  #conversationStart(primaryActorId: string): JournalEvent {
    const events = this.#engine.runtime.events(this.id);
    return events.find((event) => event.type === "agent.spawned" && event.payload.agentId === primaryActorId && event.commandId?.startsWith("conversation-reset:")) ?? events[0]!;
  }

  #scope(primaryActorId: string): ChatProjectionScope {
    return {
      conversationId: this.#conversationStart(primaryActorId).eventId,
      primaryActorId,
      ownerId: this.#engine.runtime.select(this.id, (state) => state.ownerId),
      labelOf: (actorId) => this.#engine.runtime.select(this.id, (state) => state.actors.get(actorId)?.displayName),
      scriptActorHandle: (actorId) => this.#actorPrograms.isScriptActor(this.id, actorId)
        ? this.#engine.runtime.select(this.id, (state) => { const actor = state.actors.get(actorId); return actor && addressOf(actor); }) : undefined,
      turnOf: (turnId) => {
        const turn = this.#engine.runtime.select(this.id, (state) => state.turns.get(turnId));
        if (!turn) throw new Error(`The turn ${turnId} is missing from run ${this.id}`);
        return turn;
      },
      inputOf: (inputId) => {
        const input = this.#engine.runtime.select(this.id, (state) => {
          const found = state.inputs.get(inputId);
          return found && { enqueuedBy: found.enqueuedBy, sourceEventIds: found.sourceEventIds, content: found.content, ...found.origin ? { origin: found.origin } : {} };
        });
        if (!input) throw new Error(`The input ${inputId} is missing from run ${this.id}`);
        return input;
      },
      sourceOf: (eventId) => {
        const source = this.#eventOf(eventId);
        return { type: source.type, subjectId: this.#engine.runtime.select(this.id, (state) => eventSubjectOf(state, source)) };
      },
      handleOf: (actorId) => {
        const handle = this.#engine.runtime.select(this.id, (state) => { const actor = state.actors.get(actorId); return actor && addressOf(actor); });
        if (handle === undefined) throw new Error(`The actor ${actorId} is missing from run ${this.id}`);
        return handle;
      },
      interruptedByCommand: (commandId, actorId) => {
        return this.#engine.runtime.select(this.id, (state) => this.#engine.runtime.events(this.id).some((event) => event.commandId === commandId
          && event.type === "turn.interrupted" && state.turns.get(event.payload.turnId)?.actorId === actorId));
      },
      attachmentOf: (artifactId) => {
        const artifact = this.#engine.runtime.select(this.id, (state) => state.artifacts.get(artifactId));
        if (!artifact) throw new Error(`The attachment ${artifactId} is missing`);
        return this.#attachmentInfo(artifact);
      },
    };
  }

  /** Searches from the newest event back, without copying the journal. */
  #eventOf(eventId: string): JournalEvent {
    for (const event of this.#engine.runtime.recentEvents(this.id)) if (event.eventId === eventId) return event;
    throw new Error(`The event ${eventId} is missing from run ${this.id}`);
  }

  #isLive(event: JournalEvent): boolean {
    if (event.actorId !== this.#primaryActorId) return false;
    if (event.type === "model.output.completed" || event.type === "model.output.interrupted") return this.#liveTurns.get(event.payload.turnId)?.text === true
      && this.#textPositions.covers(event.payload.turnId, event.payload.text);
    if (event.type === "model.reasoning.completed") return this.#liveTurns.get(event.payload.turnId)?.thinking === true;
    if (event.type === "tool.call.started")
      return this.#liveTurns.get(event.payload.turnId)?.tools.has(event.payload.toolCallId) === true;
    if (event.type === "tool.call.completed" || event.type === "tool.call.failed")
      return this.#liveTurns.get(event.payload.turnId)?.toolResults.has(event.payload.toolCallId) === true;
    return false;
  }

  #statusEvent(): Extract<ChatEvent, { kind: "status" }> {
    return { kind: "status", running: this.#running, ...(this.#startup ? { startup: this.#startup } : {}) };
  }

  #setStartup(startup: ChatStartupStatus | undefined): void {
    if (this.#startup?.status === startup?.status && this.#startup?.message === startup?.message) return;
    this.#startup = startup;
    this.#fanout(this.#statusEvent());
  }

  #emit(event: ChatEvent): void {
    const stamped = STAMPED_KINDS.has(event.kind) && !("at" in event && event.at)
      ? { ...event, at: new Date().toISOString() }
      : event;
    this.#events.push(stamped);
    this.#fanout(stamped);
  }

  #fanout(event: ChatEvent): void {
    for (const listener of this.#listeners) listener(event);
  }
}
