import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";

import {
    activeContextEntries,
    Agent,
    boundedToolResult,
    type AgentEvent,
    type AgentLoopTurnUpdate,
    type AgentMessage,
    type ContextLogEntry,
    type AgentSettings,
    type AgentTool,
    compact,
    compactionFailureReason,
    compactionOf,
    contextMessages,
    contextToolResults,
    convertToLlm,
    EMPTY_RESPONSE_NUDGE,
    effectiveCompactionThreshold,
    estimateContextUsage,
    estimateTokens,
    formatSkillsForPrompt,
    isRunFailure,
    type ModelRuntime,
    modelOutputReserve,
    prepareCompaction,
    prepareInstructionCompaction,
    instructionHistoryStart,
    MASKING_MIN_GAIN_FRACTION,
    maskableToolResults,
    retainedToolResultMessage,
    type Skill,
    type ThinkingLevel,
} from "@ragents/agent";
import {
    type AssistantMessage,
    type ImageContent,
    isContextOverflow,
    isRetryableAssistantError,
    type Model,
    type TextContent,
    type ToolCall,
    type ToolResultMessage,
    type UserMessage,
} from "@ragents/ai";

import { ignoredFieldsNotice } from "../agents/toolset.ts";
import type { RunFunction } from "../agents/tools.ts";
import type { MaskedToolResult, NewestOnlyMark } from "../domain/events.ts";
import { assertJsonValue, type JsonValue } from "../domain/json.ts";
import { addUsage, emptyUsage, type TurnUsage } from "../domain/model.ts";
import type { NewestOnly } from "../plugin-types.ts";
import { canonicalHash } from "../runtime/canonical-hash.ts";
import type { CompletedModelStep } from "../runtime/decisions/turns.ts";
import type { AgentHook } from "./agent-hooks.ts";
import { prepareInputAttachments } from "./attachments.ts";
import type { SkillPreload } from "./skill-preload.ts";
import type { TurnRequest, TurnResult } from "./types.ts";

type AgentUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total?: number } };

export type AgentTurnOptions = {
    request: TurnRequest<"agent">;
    signal: AbortSignal;
    modelRuntime: ModelRuntime;
    model: Model<any>;
    thinkingLevel: ThinkingLevel;
    skills: readonly Skill[];
    hooks: readonly AgentHook[];
    preload: SkillPreload | null;
    settings: AgentSettings;
    track: <T>(operation: PromiseLike<T> | T, signal?: AbortSignal) => Promise<T>;
    onDiagnostic: (message: string) => void;
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const INSTRUCTION_CHANGE_FOCUS = "The agent's instructions changed after this conversation. Describe goals, decisions, results, and created artifacts by name, purpose, and current state. "
    + "Paraphrase earlier conventions instead of quoting them. Do not copy code, formulas, commands, or syntax verbatim from the old conversation or its previous summary.";

const usageOf = (usage: AgentUsage | undefined): TurnUsage => ({
    inputTokens: usage?.input ?? 0,
    outputTokens: usage?.output ?? 0,
    cacheReadTokens: usage?.cacheRead ?? 0,
    cacheWriteTokens: usage?.cacheWrite ?? 0,
    costUsd: usage?.cost?.total ?? 0,
});

const asJson = (value: unknown) => {
    try {
        return JSON.stringify(value ?? {});
    } catch {
        return String(value);
    }
};

const asJsonValue = (value: unknown): JsonValue => JSON.parse(asJson(value)) as JsonValue;

const asText = (value: unknown): string => {
    if (typeof value === "string")
        return value;

    const content = (value as { content?: unknown })?.content;

    if (Array.isArray(content)) {
        const texts = content
            .filter((entry): entry is { type: string; text: string } => (entry as { type?: string })?.type === "text")
            .map((entry) => entry.text);

        if (texts.length > 0)
            return texts.join("\n");
    }

    return asJson(value);
};

const newestOnlyMark = (hook: string, { kind, outdatedText }: NewestOnly): NewestOnlyMark => {
    if (!kind || !outdatedText)
        throw new Error("newestOnly needs a non-empty kind and outdatedText.");

    return { hook, kind, outdatedText };
};

const lastAssistantOf = (messages: readonly AgentMessage[]): AssistantMessage | undefined =>
    [...messages].reverse().find((message): message is AssistantMessage => message.role === "assistant");

const inputText = (orientation: string, prompt: string) => [orientation, prompt].filter(Boolean).join("\n\n");

/** A retry continues behind every failed step at the end, since the journal keeps each of them. */
const withoutTrailingFailures = (messages: readonly AgentMessage[], contextWindow: number) => {
    const failed = (message: AgentMessage | undefined) =>
        message?.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted"
            || (message.stopReason === "length" && isContextOverflow(message, contextWindow)));
    let end = messages.length;

    while (failed(messages[end - 1]))
        end--;

    return messages.slice(0, end);
};

/** One turn of an LLM actor on the agent loop; its context is always the projection of the journal. */
export class AgentTurn {
    readonly #options: AgentTurnOptions;
    readonly #request: TurnRequest<"agent">;
    readonly #inputIds = new WeakMap<object, string | null>();
    readonly #unexecutedManagedCalls = new Map<string, { name: string; input: JsonValue }>();
    readonly #directToolCalls = new Map<string, { name: string; input: unknown }>();
    readonly #toolResultFiles = new Map<string, Promise<string>>();
    readonly #newestOnly = new Map<string, NewestOnlyMark>();
    #activeManagedNames = new Set<string>();
    #agent: Agent | null = null;
    #active = true;
    #usage: TurnUsage = emptyUsage();
    #failure: string | null = null;
    #modelFailure: string | null = null;
    #pendingText = "";
    #systemPrompt = "";
    #instructionFingerprint = "";
    #lastRequestFingerprint: string | undefined;
    #checkedInstructions = false;
    #contextKey: string | undefined;
    #lastAssistant: AssistantMessage | undefined;
    #retryAttempt = 0;
    #overflowRecoveryAttempted = false;
    #retryAbort: AbortController | null = null;
    #compactionAbort: AbortController | null = null;
    #compactionFailure: string | null = null;
    readonly #priorContextIds: ReadonlySet<string>;
    #settled: Promise<void> = Promise.resolve();

    constructor(options: AgentTurnOptions) {
        this.#options = options;
        this.#request = options.request;
        this.#priorContextIds = new Set(options.request.modelContext().entries.map((entry) => entry.id));
    }

    /** Runs the turn up to its last model answer; `onAccepted` marks the point from which an abort reaches the loop. */
    async run(onAccepted: () => void): Promise<void> {
        const { request, signal, model } = this.#options;
        const tools = this.#toolsOf(request);
        this.#setSystemPrompt(request.systemPrompt, tools, request.instructionPrompt);
        await this.#refreshTools(tools);
        const prepared = await prepareInputAttachments(request, model.input);

        if (signal.aborted)
            return;

        if (!(await this.#options.modelRuntime.checkAuth(model.provider)))
            throw new Error(`No key is configured for the provider ${model.provider}; it comes from the configuration of the profile.`);

        const preloadedSkills = this.#options.preload
            ? (await this.#options.track(this.#options.preload({ prompt: prepared.prompt, skills: this.#options.skills, model, signal }))) ?? ""
            : "";

        if (signal.aborted)
            return;

        const prompt: UserMessage = {
            role: "user",
            content: [
                { type: "text", text: inputText(request.orientation, prepared.prompt) },
                ...(preloadedSkills ? [{ type: "text" as const, text: preloadedSkills }] : []),
                ...prepared.attachments,
            ],
            timestamp: Date.now(),
        };
        this.#inputIds.set(prompt, request.input.id);
        const agent = this.#agentFor(request.modelContext().messages, tools);
        this.#agent = agent;
        const settled = Promise.withResolvers<void>();
        this.#settled = settled.promise;
        onAccepted();

        try {
            await agent.prompt(prompt);

            while (await this.#afterRun())
                await agent.continue();
        } finally {
            settled.resolve();
        }
    }

    async warmUp(): Promise<TurnUsage> {
        const { request, signal, model, modelRuntime, thinkingLevel, settings } = this.#options;
        const tools = this.#toolsOf(request);
        this.#setSystemPrompt(request.systemPrompt, tools, request.instructionPrompt);

        if (!(await this.#options.modelRuntime.checkAuth(model.provider)))
            throw new Error(`No key is configured for the provider ${model.provider}; it comes from the configuration of the profile.`);

        const prompt: UserMessage = { role: "user", content: [{ type: "text", text: inputText(request.orientation, request.prompt) }], timestamp: Date.now() };
        const answer = await modelRuntime.streamSimple(model, { systemPrompt: this.#systemPrompt, messages: convertToLlm([prompt]), tools }, {
            ...(thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }),
            sessionId: this.#sessionId,
            timeoutMs: settings.providerRequest.timeoutMs,
            maxRetries: 0,
            maxTokens: 1,
            signal,
        }).result();

        if (answer.stopReason === "error" || answer.stopReason === "aborted")
            throw new Error(answer.errorMessage ?? `The warm-up request ended with ${answer.stopReason}.`);

        return usageOf(answer.usage);
    }

    get #sessionId() {
        return `${this.#request.runId}.${this.#request.agentId}`;
    }

    /** Stops the loop, a waiting retry and a running compaction, and waits until the run has settled. */
    async abort(): Promise<void> {
        this.#retryAbort?.abort();
        this.#compactionAbort?.abort();
        this.#agent?.abort();
        await this.#settled;
    }

    result(): TurnResult {
        return { failure: this.#failure ?? this.#modelFailure, usage: this.#usage };
    }

    idleCompaction(): TurnResult["compactWhenIdle"] {
        const threshold = this.#options.model.compaction?.idleThreshold;
        if (threshold === undefined || this.#failure || this.#modelFailure)
            return undefined;

        const log = this.#request.modelContext().entries;
        return async (signal, finishedEventId) => {
            if (signal.aborted || log.at(-1)?.kind === "compaction" || estimateContextUsage(log).tokens <= threshold)
                return;
            const lifetime = new AbortController();
            const idleSignal = AbortSignal.any([signal, lifetime.signal]);
            try {
                await this.#options.track(this.#writeCompaction(this.#contextEntries(log), [], idleSignal, { kind: "idle", finishedEventId }), idleSignal);
            } catch (error) {
                if (!idleSignal.aborted)
                    this.#options.onDiagnostic(`Compaction of the model context failed: ${errorMessage(error)}`);
            } finally {
                lifetime.abort();
            }
        };
    }

    abortedResult(): TurnResult {
        return { failure: this.#failure ?? "The agent turn was aborted.", usage: this.#usage };
    }

    addUsage(usage: TurnUsage) {
        this.#usage = addUsage(this.#usage, usage);
    }

    /** Ends the turn: no further journal writes, and an aborted turn keeps the text it already streamed. */
    deactivate() {
        if (!this.#active)
            return;

        this.#active = false;
        this.#unexecutedManagedCalls.clear();
        this.#directToolCalls.clear();
        this.#newestOnly.clear();

        if (this.#options.signal.aborted)
            this.#recordInterruptedOutput();
    }

    #agentFor(messages: readonly AgentMessage[], tools: AgentTool[]): Agent {
        const { modelRuntime, model, thinkingLevel, settings, request } = this.#options;
        const agent: Agent = new Agent({
            initialState: { systemPrompt: this.#systemPrompt, model, thinkingLevel, tools, messages: [...messages] },
            convertToLlm,
            streamFn: (streamModel, context, options) => {
                const maxRetries = options?.maxRetries ?? settings.providerRequest.maxRetries;

                this.#lastRequestFingerprint = this.#instructionFingerprint;
                return modelRuntime.streamSimple(streamModel, context, {
                    ...options,
                    timeoutMs: options?.timeoutMs ?? settings.providerRequest.timeoutMs,
                    ...(maxRetries === undefined ? {} : { maxRetries }),
                    maxRetryDelayMs: options?.maxRetryDelayMs ?? settings.providerRequest.maxRetryDelayMs,
                });
            },
            sessionId: this.#sessionId,
            transformContext: (_messages, signal) => this.#contextForModelCall(signal),
            afterToolCall: async ({ toolCall, args, result, isError }) => this.#afterToolCall(toolCall.id, toolCall.name, args, result.content, isError),
            prepareNextTurnWithContext: async (turn): Promise<AgentLoopTurnUpdate> => {
                await this.#refreshTools(agent.state.tools);
                return { context: { ...turn.context, systemPrompt: this.#systemPrompt, tools: agent.state.tools.slice() } };
            },
            steeringSource: () => this.#steering(),
            formatUnknownToolError: (name) => this.#active && !this.#options.signal.aborted ? this.#unknownToolError(name) : undefined,
            maxRetryDelayMs: settings.providerRequest.maxRetryDelayMs,
        });
        agent.subscribe((event: AgentEvent) => this.#handleEvent(event));

        return agent;
    }

    #unknownToolError(name: string): string {
        const functions = this.#request.functionNames;

        if (functions.includes(name))
            return `The function ${name} is not a native tool. Look up its contract with typescript_api and call it in typescript_eval through context.functions.`;

        return functions.includes("typescript_api")
            ? `No function ${name} is available to you. typescript_api without names lists the available ones.`
            : `No function ${name} is available to you.`;
    }

    #setSystemPrompt(prompt: string, tools: readonly AgentTool[], instructionPrompt = prompt) {
        const skills = tools.some((tool) => tool.name === "read") ? formatSkillsForPrompt(this.#options.skills) : "";
        this.#systemPrompt = `${prompt}${skills}`;
        if (this.#agent) this.#agent.state.systemPrompt = this.#systemPrompt;
        const definitions = tools.map(({ name, description, parameters }) => ({ name, description, parameters }))
            .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
        this.#instructionFingerprint = canonicalHash({ systemPrompt: instructionPrompt + skills, tools: JSON.parse(JSON.stringify(definitions)) });
    }

    async #refreshTools(tools: AgentTool[]) {
        const request = this.#request;

        if (!request.refreshTools)
            return;

        this.#options.signal.throwIfAborted();
        const snapshot = await this.#options.track(request.refreshTools());
        this.#options.signal.throwIfAborted();

        if (!this.#active)
            throw new Error("The agent turn ended while refreshing tools.");

        Object.assign(request, snapshot);
        tools.splice(0, tools.length, ...this.#toolsOf(request));
        this.#setSystemPrompt(snapshot.systemPrompt, tools, snapshot.instructionPrompt);
    }

    #toolsOf(request: TurnRequest<"agent">): AgentTool[] {
        const names = new Set<string>();
        const allowedNames = request.allowedToolNames === null ? null : new Set(request.allowedToolNames);

        if (allowedNames && allowedNames.size !== request.allowedToolNames?.length)
            throw new Error(`agent ${request.agentId} received duplicate allowed tool names.`);

        if (allowedNames) {
            const outside = request.tools
                .map((tool) => tool.name)
                .filter((name) => !["typescript_api", "typescript_eval"].includes(name) && !allowedNames.has(name));

            if (outside.length > 0)
                throw new Error(`The agent received tools outside its allowlist: ${[...new Set(outside)].join(", ")}.`);
        }

        const tools = request.tools.map((entry) => {
            if (names.has(entry.name))
                throw new Error(`RAgents supplied duplicate agent tool ${entry.name}.`);

            names.add(entry.name);

            return this.#toolOf(entry);
        });
        this.#activeManagedNames = names;

        return tools;
    }

    #toolOf(entry: RunFunction): AgentTool {
        return {
            name: entry.name,
            label: entry.label,
            description: [entry.description, entry.longDescription].filter(Boolean).join("\n\n"),
            parameters: entry.schema,
            executionMode: entry.executionMode ?? "sequential",
            execute: async (toolCallId: string, params: unknown, toolSignal: AbortSignal | undefined) => {
                if (!this.#active)
                    throw new Error(`agent tool ${entry.name} was called outside an RAgents turn.`);

                if (this.#options.signal.aborted || toolSignal?.aborted)
                    throw new Error(`agent tool ${entry.name} was aborted.`);

                assertJsonValue(params, `agent tool ${entry.name} input`);
                this.#unexecutedManagedCalls.delete(toolCallId);
                const call = await this.#request.invoke(toolCallId, entry.name, params, this.#contextKey);
                const text = typeof call.output === "string" ? call.output : asJson(call.output);

                return {
                    content: [{
                        type: "text" as const,
                        text: call.ignoredFields.length === 0 ? text : `${ignoredFieldsNotice(entry, call.ignoredFields)}\n\n${text}`,
                    }],
                    details: {},
                    terminate: call.endsTurn,
                };
            },
        };
    }

    /** The projection of the journal plus the hidden notes of the hooks for this one call. */
    async #contextForModelCall(signal: AbortSignal | undefined): Promise<AgentMessage[]> {
        if (!this.#checkedInstructions && this.#options.model.compaction?.onInstructionChange) {
            const entries = this.#contextEntries();
            const cut = entries.findIndex((entry) => !this.#priorContextIds.has(entry.id));
            if (cut < 0) throw new Error("The current turn has no opening input in the model context.");
            const history = activeContextEntries(entries.slice(0, cut));
            if (history.some((entry) => entry.kind !== "masking" && entry.instructionFingerprint !== undefined && entry.instructionFingerprint !== this.#instructionFingerprint)) {
                const attempt = signal ? AbortSignal.any([signal, this.#options.signal]) : this.#options.signal;
                try {
                    await this.#writeCompaction(entries, [], attempt, { kind: "instructions-changed", firstKeptId: entries[cut]!.id });
                } catch (error) {
                    if (attempt.aborted) throw error;
                    this.#options.onDiagnostic(`Compaction after the instructions changed failed: ${errorMessage(error)}`);
                    this.#failure = `The instructions changed and the history could not be summarized: ${compactionFailureReason(error)} Send another message to try again.`;
                    throw new Error(this.#failure);
                }
            }
            this.#checkedInstructions = true;
        }
        const notes: AgentMessage[] = [];

        for (const hook of this.#options.hooks) {
            if (!hook.beforeModelCall)
                continue;

            try {
                const note = await this.#options.track(hook.beforeModelCall({
                    signal,
                    modelReadsImages: this.#options.model.input.includes("image"),
                    retentionTokens: Math.floor(compactionOf(this.#options.model).values.keepRecentTokens / 2),
                    toolNames: this.#agent?.state.tools.map((tool) => tool.name) ?? [],
                    kept: this.#request.hookState.kept(hook.id),
                    keep: (value) => {
                        if (!this.#active)
                            throw new Error(`The hook ${hook.id} is stale: its agent turn has ended.`);

                        this.#request.hookState.keep(hook.id, value);
                    },
                }));

                if (note !== undefined)
                    notes.push({ role: "custom", customType: hook.id, content: note, display: false, timestamp: Date.now() });
            } catch (error) {
                this.#hookFailed(hook.id, "beforeModelCall", error);
            }
        }

        await this.#checkCompaction(lastAssistantOf(this.#request.modelContext().messages), false, notes);

        if (this.#overflowRecoveryAttempted && this.#modelFailure)
            throw new Error(this.#modelFailure);

        const context = this.#request.modelContext();
        this.#contextKey = context.key;
        const { model, thinkingLevel } = this.#options;
        if (this.#nextRequestTokens(notes) + modelOutputReserve(model, thinkingLevel) > model.contextWindow) {
            const reason = this.#compactionFailure
                ? `the summary could not be completed: ${this.#compactionFailure}`
                : "the retained context and request instructions leave insufficient room for the model output.";
            this.#modelFailure = `Context overflow recovery failed: ${reason} Send another message to try again.`;
            throw new Error(this.#modelFailure);
        }

        const activeIds = new Set(activeContextEntries(context.entries).map((entry) => entry.id));
        const entries = await Promise.all(this.#contextEntries().map(async (entry) => activeIds.has(entry.id) && entry.kind === "message" && entry.message.role === "toolResult"
            ? { ...entry, message: { ...entry.message, content: await this.#boundedResult(entry.message.content) } }
            : entry));
        const projected = contextMessages(entries, this.#options.model.contextWindow);
        const messages = this.#overflowRecoveryAttempted || this.#retryAttempt > 0
            ? withoutTrailingFailures(projected, this.#options.model.contextWindow)
            : projected;

        return [...messages, ...notes];
    }

    async #boundedResult(content: readonly (TextContent | ImageContent)[]): Promise<(TextContent | ImageContent)[]> {
        const bounded = boundedToolResult(content, this.#options.model.contextWindow);
        if (bounded.length === content.length && bounded.every((part, index) => part === content[index])) return bounded;
        const text = content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
        const hash = createHash("sha256").update(text).digest("hex");
        const file = this.#toolResultFiles.get(hash) ?? this.#request.storeAttachment(`tool-result-${hash.slice(0, 24)}.txt`, Buffer.from(text), true);
        this.#toolResultFiles.set(hash, file);
        return boundedToolResult(content, this.#options.model.contextWindow, `Full text: @attachments/${await file}. Read in parts; use shell byte ranges with cwd: "@attachments" for long lines.`);
    }

    async #afterToolCall(toolCallId: string, toolName: string, args: unknown, original: (TextContent | ImageContent)[], isError: boolean) {
        let content = original;
        let error = isError;
        let replaced = false;

        for (const hook of this.#options.hooks) {
            if (!hook.afterToolCall)
                continue;

            try {
                const replacement = await this.#options.track(hook.afterToolCall(
                    { toolCallId, toolName, args, content, isError: error },
                    { signal: this.#agent?.signal, modelReadsImages: this.#options.model.input.includes("image") },
                ));

                if (!replacement)
                    continue;

                if (replacement.newestOnly)
                    this.#newestOnly.set(toolCallId, newestOnlyMark(hook.id, replacement.newestOnly));

                if (!("content" in replacement))
                    continue;

                content = replacement.content.map((part) => ({ ...part }));
                error = replacement.isError ?? error;
                replaced = true;
            } catch (failure) {
                this.#hookFailed(hook.id, "afterToolCall", failure);
            }
        }

        // A replacement keeps the call's end of the turn, but the model always gets to react to an error.
        return replaced ? { content, isError: error, ...(error ? { terminate: false } : {}) } : undefined;
    }

    #hookFailed(id: string, phase: string, error: unknown) {
        this.#failure ??= `agent hook ${id} failed during ${phase}: ${errorMessage(error)}`;
    }

    async #steering(): Promise<UserMessage[]> {
        if (!this.#active || this.#options.signal.aborted)
            return [];

        const messages: UserMessage[] = [];

        for (const steered of this.#request.claimSteering()) {
            const prepared = await prepareInputAttachments(
                { ...this.#request, attachments: steered.attachments, prompt: steered.prompt },
                this.#options.model.input,
            );
            const message: UserMessage = {
                role: "user",
                content: [{ type: "text", text: inputText(steered.orientation, prepared.prompt) }, ...prepared.attachments],
                timestamp: Date.now(),
            };
            this.#inputIds.set(message, steered.input.id);
            messages.push(message);
        }

        return messages;
    }

    #handleEvent(event: AgentEvent) {
        if (!this.#active)
            return;

        const request = this.#request;

        if (event.type === "message_update") {
            if (this.#options.signal.aborted)
                return;

            const delta = event.assistantMessageEvent;

            if (delta.type === "text_delta" && delta.delta) {
                this.#pendingText += delta.delta;
                request.publish({ kind: "text", delta: delta.delta });
            } else if (delta.type === "thinking_delta" && delta.delta)
                request.publish({ kind: "thinking", delta: delta.delta });
            else if (delta.type === "toolcall_delta" && delta.delta)
                request.progress?.();

            return;
        }

        if (event.type === "message_start") {
            if (event.message.role === "user")
                this.#overflowRecoveryAttempted = false;

            return;
        }

        if (event.type === "tool_execution_start") {
            const { toolCallId: id, toolName: name, args } = event;
            request.publish({ kind: "tool", id, name, arguments: asJson(args) });

            if (this.#activeManagedNames.has(name)) {
                this.#unexecutedManagedCalls.set(id, { name, input: asJsonValue(args) });
            } else {
                assertJsonValue(args, `agent tool ${name} input`);
                this.#directToolCalls.set(id, { name, input: args });
                request.recordTool?.({ kind: "started", id, name, input: args });
            }

            return;
        }

        if (event.type === "tool_execution_end") {
            const id = event.toolCallId;
            request.publish({ kind: "tool-result", id, result: asText(event.result), isError: event.isError });
            const unexecuted = this.#unexecutedManagedCalls.get(id);

            if (unexecuted) {
                this.#unexecutedManagedCalls.delete(id);

                if (event.isError) {
                    request.recordTool?.({ kind: "started", id, name: unexecuted.name, input: unexecuted.input });
                    request.recordTool?.({ kind: "failed", id, name: unexecuted.name, error: asText(event.result) });
                }
            }

            const direct = this.#directToolCalls.get(id);

            if (direct) {
                this.#directToolCalls.delete(id);
                const output = asText(event.result);
                request.recordTool?.(event.isError
                    ? { kind: "failed", id, name: direct.name, error: output }
                    : { kind: "completed", id, name: direct.name, output });
            }

            return;
        }

        if (event.type !== "message_end")
            return;

        const message = event.message;

        if (message.role === "user") {
            const inputId = this.#inputIds.get(message);

            if (inputId === undefined && message.content !== EMPTY_RESPONSE_NUDGE)
                throw new Error("The agent loop added a user message that no input and no nudge explains.");

            request.recordContext({ kind: "input", inputId: inputId ?? null, content: message.content, instructionFingerprint: this.#instructionFingerprint });
            return;
        }

        if (message.role === "toolResult") {
            const result = message as ToolResultMessage;
            const newestOnly = this.#newestOnly.get(result.toolCallId);
            this.#newestOnly.delete(result.toolCallId);
            request.recordContext({
                kind: "tool-result", toolCallId: result.toolCallId, toolName: result.toolName, isError: result.isError, content: result.content,
                ...(newestOnly ? { newestOnly } : {}),
            });
            return;
        }

        if (message.role !== "assistant")
            return;

        this.#usage = addUsage(this.#usage, usageOf(message.usage));

        if (this.#options.signal.aborted || message.stopReason === "aborted") {
            this.#recordInterruptedOutput();
            this.#failure ??= "The agent turn was aborted.";
            return;
        }

        if (isRunFailure(message)) {
            this.#failure ??= message.errorMessage ?? "The agent loop failed without a message.";
            return;
        }

        this.#pendingText = "";
        this.#uniqueToolCallIds(message);
        const { role: _role, ...step } = message;
        request.recordContext({ kind: "step", step: { ...step as unknown as CompletedModelStep, instructionFingerprint: this.#instructionFingerprint } });
        this.#lastAssistant = message;

        if (message.stopReason !== "error" && !isContextOverflow(message, this.#options.model.contextWindow)) {
            this.#overflowRecoveryAttempted = false;
            this.#retryAttempt = 0;
        }

        // A retry or a compaction continues after a provider error, so only the last answer decides.
        this.#modelFailure = message.stopReason === "error"
            ? message.errorMessage ?? "The model provider returned an error."
            : message.stopReason === "length"
                ? "The model response hit the output token limit before producing a complete answer."
                : null;
    }

    /** The journal keys a tool call by its ID; a model that reuses one gets a suffixed ID before the loop runs the call. */
    #uniqueToolCallIds(message: AssistantMessage) {
        const calls = message.content.filter((block): block is ToolCall => block.type === "toolCall");

        if (calls.length === 0)
            return;

        const used = new Set(this.#request.modelContext().messages.flatMap((entry) => entry.role === "assistant"
            ? entry.content.flatMap((block) => block.type === "toolCall" ? [block.id] : [])
            : []));

        for (const call of calls) {
            let id = call.id;

            for (let suffix = 2; used.has(id); suffix++)
                id = `${call.id}-${suffix}`;

            call.id = id;
            used.add(id);
        }
    }

    #recordInterruptedOutput() {
        if (!this.#pendingText.trim())
            return;

        this.#request.emit({ kind: "assistant-interrupted", text: this.#pendingText });
        this.#pendingText = "";
    }

    async #afterRun(): Promise<boolean> {
        const message = this.#lastAssistant;
        this.#lastAssistant = undefined;

        if (!message || this.#failure || !this.#active || this.#options.signal.aborted)
            return false;

        if (this.#isRetryable(message) && (await this.#prepareRetry()))
            return true;

        if (this.#options.signal.aborted)
            return false;

        if (message.stopReason === "error")
            this.#retryAttempt = 0;

        if (await this.#checkCompaction(message))
            return true;

        if (!this.#modelFailure && !message.content.some((part) => part.type === "toolCall" || (part.type === "text" && part.text.trim())))
            this.#modelFailure = "The model ended the turn without an answer.";

        return false;
    }

    #isRetryable(message: AssistantMessage) {
        return !isContextOverflow(message, this.#options.model.contextWindow ?? 0) && isRetryableAssistantError(message);
    }

    async #prepareRetry(): Promise<boolean> {
        const settings = this.#options.settings.retry;

        if (!settings.enabled || this.#retryAttempt >= settings.maxRetries)
            return false;

        this.#retryAttempt++;
        const agent = this.#agent!;
        agent.state.messages = withoutTrailingFailures(agent.state.messages, this.#options.model.contextWindow);
        this.#retryAbort = new AbortController();

        try {
            await sleep(settings.baseDelayMs * 2 ** (this.#retryAttempt - 1), undefined, {
                signal: AbortSignal.any([this.#retryAbort.signal, this.#options.signal]),
            });
        } catch {
            this.#retryAttempt = 0;
            return false;
        } finally {
            this.#retryAbort = null;
        }

        return true;
    }

    /** After a context overflow compacts and retries once; over the threshold of the turn's model compacts without a retry. */
    async #checkCompaction(assistant: AssistantMessage | undefined, afterResponse = true, notes: readonly AgentMessage[] = []): Promise<boolean> {
        const { model } = this.#options;

        if (afterResponse && (assistant?.stopReason === "aborted" || (model.compaction?.idleThreshold !== undefined && !this.#modelFailure)))
            return false;

        const contextWindow = model.contextWindow ?? 0;
        const sameModel = assistant?.provider === model.provider && assistant.model === model.id;
        const log = this.#request.modelContext().entries;
        const compactionIndex = log.findLastIndex((entry) => entry.kind === "compaction");
        const assistantIndex = log.findLastIndex((entry) => entry.kind === "message" && entry.message.role === "assistant");

        if (assistant && sameModel && assistantIndex > compactionIndex && isContextOverflow(assistant, contextWindow)) {
            if (assistant.stopReason === "stop")
                return this.#compact(false, notes);

            if (this.#overflowRecoveryAttempted) {
                this.#modelFailure = "The model context overflowed again after compaction and one retry. Send another message to continue.";
                return false;
            }

            this.#overflowRecoveryAttempted = true;
            return this.#compact(true, notes);
        }

        await this.#mask(notes);
        return this.#nextRequestTokens(notes) > effectiveCompactionThreshold(model, this.#options.thinkingLevel) ? this.#compact(false, notes) : false;
    }

    /** Above the model's mask threshold, replaces every eligible older tool result by a hook's stub in one journaled step that frees enough to be worth its cache invalidation. */
    async #mask(notes: readonly AgentMessage[]) {
        const { model } = this.#options;
        const threshold = model.compaction?.maskThreshold;
        const hooks = this.#options.hooks.filter((hook) => hook.beforeMasking);
        if (threshold === undefined || hooks.length === 0 || !this.#active)
            return;
        const tokensBefore = this.#nextRequestTokens(notes);
        if (tokensBefore <= threshold)
            return;
        const entries = this.#contextEntries();
        const window = model.contextWindow;
        const tokensOf = (message: ToolResultMessage) => estimateTokens({ ...message, content: boundedToolResult(message.content, window) });
        const results = new Map(entries.flatMap((entry) => entry.kind === "message" && entry.message.role === "toolResult" ? [[entry.id, entry.message as ToolResultMessage]] : []));
        const candidates = maskableToolResults(entries, model.compaction!.keepRecentTokens, this.#request.modelContext().newestOnlyIds);
        const minimum = tokensBefore * MASKING_MIN_GAIN_FRACTION;
        if (candidates.reduce((sum, id) => sum + tokensOf(results.get(id)!), 0) < minimum)
            return;
        const signal = this.#agent?.signal;
        try {
            const masks: MaskedToolResult[] = [];
            for (const hook of hooks) {
                const contribution = await this.#options.track(hook.beforeMasking!({
                    signal,
                    modelReadsImages: model.input.includes("image"),
                    retentionTokens: Math.floor(compactionOf(model).values.keepRecentTokens / 2),
                    toolNames: this.#agent?.state.tools.map((tool) => tool.name) ?? [],
                    toolResultIds: candidates,
                    kept: this.#request.hookState.kept(hook.id),
                    keep: (value) => {
                        if (!this.#active)
                            throw new Error(`The hook ${hook.id} is stale: its agent turn has ended.`);

                        this.#request.hookState.keep(hook.id, value);
                    },
                }));
                signal?.throwIfAborted();
                for (const { toolResultId, text } of contribution?.masks ?? []) {
                    if (!candidates.includes(toolResultId) || masks.some((mask) => mask.toolResultId === toolResultId))
                        throw new Error(`The hook ${hook.id} masks ${toolResultId}, which is no maskable tool result or was masked twice.`);
                    if (!text)
                        throw new Error(`The hook ${hook.id} gives ${toolResultId} an empty mask.`);
                    const original = results.get(toolResultId)!;
                    if (tokensOf({ ...original, content: [{ type: "text", text }] }) < tokensOf(original))
                        masks.push({ toolResultId, text });
                }
            }
            if (masks.length === 0 || !this.#active)
                return;
            const byId = new Map(masks.map((mask) => [mask.toolResultId, mask.text]));
            const masked: ContextLogEntry[] = [...entries.map((entry) => entry.kind === "message" && byId.has(entry.id)
                ? { ...entry, message: { ...entry.message as ToolResultMessage, content: [{ type: "text" as const, text: byId.get(entry.id)! }] }, original: entry.message as ToolResultMessage }
                : entry), { kind: "masking", id: "masking-result" }];
            const estimated = (log: readonly ContextLogEntry[]) => contextMessages(log, window).reduce((sum, message) => sum + estimateTokens(message), 0);
            if (estimated(entries) - estimated(masked) < minimum)
                return;
            this.#request.recordContext({ kind: "masking", masking: { masks, tokensBefore, tokensAfter: this.#nextRequestTokens(notes, masked) } });
        } catch (error) {
            if (!signal?.aborted && !this.#options.signal.aborted)
                this.#options.onDiagnostic(`Masking of the model context failed: ${errorMessage(error)}`);
        }
    }

    #contextEntries(entries = this.#request.modelContext().entries): ContextLogEntry[] {
        return entries.map((entry) => {
            if (this.#options.model.reasoningReplay !== "current-turn" || !this.#priorContextIds.has(entry.id)
                || entry.kind !== "message" || entry.message.role !== "assistant") return entry;
            return { ...entry, message: { ...entry.message,
                content: entry.message.content.flatMap((block): AssistantMessage["content"] => {
                    if (block.type === "thinking") return [];
                    if (block.type !== "toolCall") return [block];
                    const { thoughtSignature: _signature, ...call } = block;
                    return [call];
                }),
                usage: { ...entry.message.usage, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
            } };
        });
    }

    #nextRequestTokens(notes: readonly AgentMessage[] = [], entries = this.#contextEntries()): number {
        const window = this.#options.model.contextWindow;
        const messages = contextMessages(entries, window);
        const tools = this.#agent?.state.tools.map(({ name, description, parameters }) => ({ name, description, parameters })) ?? [];
        const prefix = Math.ceil((this.#systemPrompt.length + JSON.stringify(tools).length) / 4);
        const estimated = messages.reduce((sum, message) => sum + estimateTokens(message), prefix);
        return Math.max(estimateContextUsage(entries, window).tokens, estimated) + notes.reduce((sum, message) => sum + estimateTokens(message), 0);
    }

    async #compact(retry: boolean, requestNotes: readonly AgentMessage[] = []): Promise<boolean> {
        const abort = new AbortController();
        this.#compactionAbort = abort;
        this.#compactionFailure = null;
        const signal = AbortSignal.any([abort.signal, this.#options.signal]);
        try {
            await this.#writeCompaction(this.#contextEntries(), requestNotes, signal);
            if (!this.#active || signal.aborted) return false;
            const messages = this.#request.modelContext().messages;
            if (this.#agent)
                this.#agent.state.messages = retry ? withoutTrailingFailures(messages, this.#options.model.contextWindow) : [...messages];
            if (retry)
                this.#modelFailure = null;
            return retry;
        } catch (error) {
            if (!signal.aborted) {
                this.#compactionFailure = compactionFailureReason(error);
                this.#options.onDiagnostic(`Compaction of the model context failed: ${errorMessage(error)}`);
                if (retry) {
                    this.#modelFailure = this.#compactionFailure === "there is no context to compact."
                        ? "Context overflow recovery failed: there is no context to compact. Send another message to continue."
                        : `Context overflow recovery failed: the summary could not be completed: ${this.#compactionFailure} Send another message to try again.`;
                }
            }
            return false;
        } finally {
            if (this.#compactionAbort === abort)
                this.#compactionAbort = null;
        }
    }

    async #prepareBudgetCompaction(entries: ContextLogEntry[], signal: AbortSignal, finishedEventId?: string) {
        const { model } = this.#options;
        const compaction = compactionOf(model);
        const initial = prepareCompaction(entries, compaction.values);
        const lastEntry = entries.findLast((entry) => entry.kind === "message");
        const canCloseLoop = entries.some((entry) => entry.kind === "message" && entry.message.role === "assistant" && entry.message.content.length > 0)
            && lastEntry?.kind === "message" && (lastEntry.message.role === "assistant" || lastEntry.message.role === "toolResult");
        if (!initial && !canCloseLoop)
            throw new Error("there is no context to compact.");
        const archived = new Set(entries.slice(0, instructionHistoryStart(entries))
            .filter((entry) => entry.kind === "message" && entry.message.role === "toolResult").map((entry) => entry.id));
        const retained = new Set<string>();
        const notes: string[] = [];
        for (const hook of this.#options.hooks) {
            const contribution = await this.#options.track(hook.beforeCompaction?.({
                signal,
                modelReadsImages: model.input.includes("image"),
                retentionTokens: Math.floor(compaction.values.keepRecentTokens / 2),
                firstKeptEventId: initial?.firstKeptId ?? lastEntry!.id,
                toolNames: this.#agent?.state.tools.map((tool) => tool.name) ?? [],
                kept: this.#request.hookState.kept(hook.id),
                keep: (value) => {
                    signal.throwIfAborted();
                    if (!finishedEventId && !this.#active) throw new Error(`The hook ${hook.id} is stale: its agent turn has ended.`);
                    this.#request.hookState.keep(hook.id, value);
                },
            }));
            signal.throwIfAborted();
            for (const id of contribution?.toolResultIds ?? []) {
                if (!archived.has(id)) retained.add(id);
            }
            if (contribution?.contextNotes) notes.push(contribution.contextNotes);
        }
        const retention = {
            toolResultIds: [...retained],
            ...(notes.length > 0 ? { contextNotes: notes.join("\n\n") } : {}),
        };
        let preparation = prepareCompaction(entries, compaction.values, retention);
        const keptTokens = preparation ? entries.slice(entries.findIndex((entry) => entry.id === preparation!.firstKeptId))
            .reduce((sum, entry) => sum + (entry.kind === "message" ? estimateTokens(entry.message) : 0), 0) : Infinity;
        const retentionTokens = contextToolResults(entries).filter((result) => retained.has(result.entryId))
            .reduce((sum, result) => sum + estimateTokens(retainedToolResultMessage(result)), Math.ceil(notes.join("\n\n").length / 4));
        const continuation: ContextLogEntry & { kind: "message"; message: UserMessage } = { kind: "message", id: `compaction-continuation:${this.#request.turnId}:${entries.length}`, message: {
            role: "user", content: "Continue the current task from the checkpoint. Completed tool calls need no repetition.", timestamp: Date.now(),
        } };
        const closeLoop = canCloseLoop && keptTokens > compaction.values.keepRecentTokens - retentionTokens;
        if (closeLoop) {
            preparation = prepareCompaction([...entries, continuation], compaction.values, { ...retention, firstKeptId: continuation.id });
        }
        if (!preparation) throw new Error("The compaction has no history after retaining tool results.");
        if (closeLoop && finishedEventId) preparation.firstKeptId = finishedEventId;
        return { preparation, continuation: closeLoop && !finishedEventId ? continuation : undefined };
    }

    async #writeCompaction(entries: ContextLogEntry[], requestNotes: readonly AgentMessage[], signal: AbortSignal,
        trigger?: { kind: "idle"; finishedEventId: string } | { kind: "instructions-changed"; firstKeptId: string }) {
        const { model, modelRuntime, thinkingLevel } = this.#options;
        const compaction = compactionOf(model);
        const changed = trigger?.kind === "instructions-changed";
        const { preparation, continuation } = changed
            ? { preparation: prepareInstructionCompaction(entries, trigger.firstKeptId, compaction.values), continuation: undefined }
            : await this.#prepareBudgetCompaction(entries, signal, trigger?.finishedEventId);
        signal.throwIfAborted();
        const auth = await modelRuntime.getAuth(model);
        const headers = auth?.auth.headers
            ? Object.fromEntries(Object.entries(auth.auth.headers).filter((entry): entry is [string, string] => entry[1] !== null))
            : undefined;
        const result = await this.#options.track(compact(
            preparation,
            model,
            auth?.auth.apiKey,
            headers,
            changed ? INSTRUCTION_CHANGE_FOCUS : undefined,
            signal,
            thinkingLevel,
            async (streamModel, context, options) => {
                signal.throwIfAborted();
                const stream = modelRuntime.streamSimple(streamModel, context, options);
                for await (const event of stream) {
                    signal.throwIfAborted();
                    if ("delta" in event && event.delta)
                        this.#request.progress?.();
                }
                return stream;
            },
            auth?.env,
        ));

        signal.throwIfAborted();
        if (trigger?.kind !== "idle" && !this.#active) throw new Error("The agent turn ended during compaction.");
        const retainedEntries = continuation ? [...entries, continuation] : entries;
        const projected = [...retainedEntries, { kind: "compaction" as const, id: "compaction-result", timestamp: Date.now(), ...result }];
        const nextTokens = this.#nextRequestTokens(requestNotes, projected);
        if ((!changed && nextTokens >= this.#nextRequestTokens(requestNotes, entries)) || nextTokens + modelOutputReserve(model, thinkingLevel) > model.contextWindow)
            throw new Error("The summary and retained context do not reduce the request enough to fit the model window.");

        if (continuation) {
            this.#request.recordContext({ kind: "input", inputId: null, content: continuation.message.content, instructionFingerprint: this.#instructionFingerprint });
            result.firstKeptId = this.#request.modelContext().entries.at(-1)!.id;
        }
        this.#request.recordContext({
            kind: "compaction",
            compaction: {
                summary: result.summary,
                instructionFingerprint: changed ? this.#instructionFingerprint : this.#lastRequestFingerprint ?? this.#instructionFingerprint,
                ...(changed ? { reason: "instructions-changed" as const } : {}),
                firstKeptEventId: result.firstKeptId,
                tokensBefore: result.tokensBefore,
                provider: model.provider,
                model: model.id,
                readFiles: result.readFiles,
                modifiedFiles: result.modifiedFiles,
                ...(result.retainedToolResultIds ? { retainedToolResultIds: result.retainedToolResultIds } : {}),
                threshold: { tokens: compaction.values.threshold, source: compaction.source },
            },
        });
    }
}
