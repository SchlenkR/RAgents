/** Context compaction over the context log of one agent; pure functions, the caller persists the result. */

import type { AgentMessage, StreamFn, ThinkingLevel } from "../../loop/index.ts";
import type { AssistantMessage, Context, Model, ModelCompaction, SimpleStreamOptions, Usage, UserAttachment } from "@ragents/ai";
import { CHARS_PER_TOKEN, completeSimple, estimateMessageTokens, estimateTextAndImageContentTokens, estimateTextTokens, getSupportedThinkingLevels, isContextOverflow, isRetryableAssistantError } from "@ragents/ai";
import { type ContextCompaction, type ContextLogEntry, contextMessages, latestCompaction, latestContextBoundary } from "../context-log.ts";
import { convertToLlm } from "../messages.ts";
import { contextToolResults, retainedToolResultMessage } from "../tool-results.ts";
import { boundedText } from "../tool-result-limit.ts";
import {
	computeFileLists,
	createFileOps,
	extractFileOpsFromMessage,
	type FileOperations,
	formatFileOperations,
	SUMMARIZATION_SYSTEM_PROMPT,
	serializeConversation,
	collectUserAttachments,
} from "./utils.ts";

/** Earlier compaction lists plus the file operations of the summarized messages. */
function extractFileOperations(messages: AgentMessage[], previous: ContextCompaction | undefined): FileOperations {
	const fileOps = createFileOps();
	for (const file of previous?.readFiles ?? []) fileOps.read.add(file);
	for (const file of previous?.modifiedFiles ?? []) fileOps.edited.add(file);
	for (const msg of messages) {
		extractFileOpsFromMessage(msg, fileOps);
	}
	return fileOps;
}

function messageOf(entry: ContextLogEntry): AgentMessage | undefined {
	return entry.kind === "message" ? entry.message : undefined;
}

/** Result of compact(); the caller records it as a compaction entry. */
export interface CompactionResult {
	summary: string;
	firstKeptId: string;
	tokensBefore: number;
	estimatedTokensAfter?: number;
	readFiles: string[];
	modifiedFiles: string[];
	retainedToolResultIds?: string[];
}

// ============================================================================
// Compaction values of a model
// ============================================================================

const CATALOG_RESERVE_TOKENS = 16384;
export const MODEL_OUTPUT_RESERVE_TOKENS = 8192;
const THINKING_RESERVE_TOKENS = { minimal: 1024, low: 2048, medium: 4096, high: 8192, xhigh: 16384, max: 32768 };
type CompactionModel = Pick<Model<any>, "contextWindow" | "maxTokens"> & Partial<Pick<Model<any>, "reasoning" | "thinkingLevelMap">>;

export function reasoningReserve(model: CompactionModel, level: ThinkingLevel = "off"): number {
	if (!model.reasoning) return 0;
	const effort = model.thinkingLevelMap?.[level] ?? level;
	if (effort === "off" || effort === "none") return 0;
	return Object.hasOwn(THINKING_RESERVE_TOKENS, effort)
		? THINKING_RESERVE_TOKENS[effort as keyof typeof THINKING_RESERVE_TOKENS]
		: model.maxTokens;
}

export function modelOutputReserve(model: CompactionModel, level: ThinkingLevel = "off"): number {
	return Math.min(MODEL_OUTPUT_RESERVE_TOKENS + reasoningReserve(model, level), model.maxTokens > 0 ? model.maxTokens : Infinity);
}

export function effectiveCompactionThreshold(model: Model<any>, level: ThinkingLevel = "off"): number {
	return Math.min(compactionOf(model).values.threshold, model.contextWindow - modelOutputReserve(model, level));
}

/** The catalog standard of a model without own values: compact 16384 tokens below its context window. */
export function catalogCompaction(model: Pick<Model<any>, "contextWindow">): ModelCompaction {
	return {
		threshold: model.contextWindow - CATALOG_RESERVE_TOKENS,
		keepRecentTokens: 20000,
		summaryTokens: Math.floor(0.8 * CATALOG_RESERVE_TOKENS),
	};
}

/** Where the compaction values of a model come from. */
export type CompactionSource = "model" | "catalog";

/** The compaction values an agent applies on a model: its own, else the catalog standard. */
export function compactionOf(model: Model<any>): { values: ModelCompaction; source: CompactionSource } {
	return model.compaction
		? { values: model.compaction, source: "model" }
		: { values: catalogCompaction(model), source: "catalog" };
}

const REQUIRED_COMPACTION_KEYS: readonly string[] = ["threshold", "keepRecentTokens", "summaryTokens"];
const OPTIONAL_COMPACTION_KEYS: readonly string[] = ["idleThreshold", "maskThreshold", "onInstructionChange"];

/** Why a value is no valid set of compaction values, or undefined; with a model also whether they fit its context window and output limit. */
export function compactionProblem(
	value: unknown,
	model?: CompactionModel,
): string | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return "compaction needs threshold, keepRecentTokens and summaryTokens";
	}
	const fields = value as Record<string, unknown>;
	const unknown = Object.keys(fields).find((key) => !OPTIONAL_COMPACTION_KEYS.includes(key) && !REQUIRED_COMPACTION_KEYS.includes(key));
	if (unknown) return `compaction.${unknown} is not supported`;
	const invalid = REQUIRED_COMPACTION_KEYS.find((key) => !Number.isSafeInteger(fields[key]) || (fields[key] as number) < 1);
	if (invalid) return `compaction.${invalid} must be a positive integer`;
	const { threshold, idleThreshold, maskThreshold, keepRecentTokens, summaryTokens } = value as ModelCompaction;
	if (Object.hasOwn(fields, "onInstructionChange") && typeof fields.onInstructionChange !== "boolean")
		return "compaction.onInstructionChange must be a boolean";
	if (Object.hasOwn(fields, "idleThreshold")) {
		if (typeof idleThreshold !== "number" || !Number.isSafeInteger(idleThreshold) || idleThreshold < 1) return "compaction.idleThreshold must be a positive integer";
		if (idleThreshold >= threshold) return `compaction.idleThreshold (${idleThreshold}) must stay below threshold (${threshold})`;
	}
	if (Object.hasOwn(fields, "maskThreshold")) {
		if (typeof maskThreshold !== "number" || !Number.isSafeInteger(maskThreshold) || maskThreshold < 1) return "compaction.maskThreshold must be a positive integer";
		if (maskThreshold >= threshold) return `compaction.maskThreshold (${maskThreshold}) must stay below threshold (${threshold})`;
		if (maskThreshold <= keepRecentTokens) return `compaction.maskThreshold (${maskThreshold}) must stay above keepRecentTokens (${keepRecentTokens})`;
	}
	if (keepRecentTokens + summaryTokens >= threshold) {
		return `compaction: keepRecentTokens plus summaryTokens (${keepRecentTokens + summaryTokens}) must stay below threshold (${threshold})`;
	}
	if (!model) return undefined;
	if (threshold + summaryTokens >= model.contextWindow) {
		return `compaction: threshold plus summaryTokens (${threshold + summaryTokens}) must stay below the context window (${model.contextWindow})`;
	}
	if (model.maxTokens > 0 && summaryTokens > model.maxTokens) {
		return `compaction.summaryTokens (${summaryTokens}) exceeds the output limit (${model.maxTokens})`;
	}
	const levels = getSupportedThinkingLevels({ reasoning: model.reasoning ?? false,
		...(model.thinkingLevelMap ? { thinkingLevelMap: model.thinkingLevelMap } : {}) });
	const reserve = Math.max(...levels.map((level) => modelOutputReserve(model, level)));
	if (threshold + reserve > model.contextWindow) {
		return `compaction.threshold (${threshold}) leaves less than the reasoning/output reserve (${reserve}) below the context window (${model.contextWindow}); use a threshold at most ${model.contextWindow - reserve}`;
	}
	return undefined;
}

/** The summary of a split turn's beginning gets five eighths of the summary budget, the ratio the forked runtime used. */
const turnPrefixTokens = (summaryTokens: number): number => Math.round((summaryTokens * 5) / 8);

// ============================================================================
// Token calculation
// ============================================================================

/**
 * Calculate total context tokens from usage.
 * Uses the native totalTokens field when available, falls back to computing from components.
 */
export function calculateContextTokens(usage: Usage): number {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

/**
 * Get usage from an assistant message if available.
 * Skips aborted, error, and all-zero usage messages as they don't have valid usage data.
 */
function getAssistantUsage(msg: AgentMessage): Usage | undefined {
	if (msg.role === "assistant" && "usage" in msg) {
		const assistantMsg = msg as AssistantMessage;
		if (
			assistantMsg.stopReason !== "aborted" &&
			assistantMsg.stopReason !== "error" &&
			assistantMsg.usage &&
			calculateContextTokens(assistantMsg.usage) > 0
		) {
			return assistantMsg.usage;
		}
	}
	return undefined;
}

export interface ContextUsageEstimate {
	tokens: number;
	usageTokens: number;
	trailingTokens: number;
	lastUsageIndex: number | null;
}

function getLastAssistantUsageInfo(messages: AgentMessage[], startIndex: number): { usage: Usage; index: number } | undefined {
	for (let i = messages.length - 1; i >= startIndex; i--) {
		const usage = getAssistantUsage(messages[i]);
		if (usage) return { usage, index: i };
	}
	return undefined;
}

/**
 * Estimate context tokens from messages, using the last assistant usage when available.
 * If there are messages after the last usage, estimate their tokens with estimateTokens.
 */
export function estimateContextTokens(messages: AgentMessage[], usageStartIndex = 0): ContextUsageEstimate {
	const usageInfo = getLastAssistantUsageInfo(messages, usageStartIndex);

	if (!usageInfo) {
		let estimated = 0;
		for (const message of messages) {
			estimated += estimateTokens(message);
		}
		return {
			tokens: estimated,
			usageTokens: 0,
			trailingTokens: estimated,
			lastUsageIndex: null,
		};
	}

	const usageTokens = calculateContextTokens(usageInfo.usage);
	let trailingTokens = 0;
	for (let i = usageInfo.index + 1; i < messages.length; i++) {
		trailingTokens += estimateTokens(messages[i]);
	}

	return {
		tokens: usageTokens + trailingTokens,
		usageTokens,
		trailingTokens,
		lastUsageIndex: usageInfo.index,
	};
}

/** The first message whose reported usage measures the context: after the latest compaction or masking, each later entry is one message. */
function usageStartIndex(entries: readonly ContextLogEntry[], messages: readonly AgentMessage[]): number {
	const boundary = latestContextBoundary(entries);
	return boundary ? messages.length - (entries.length - entries.lastIndexOf(boundary) - 1) : 0;
}

export function estimateContextUsage(entries: readonly ContextLogEntry[], contextWindow?: number): ContextUsageEstimate {
	const messages = contextMessages(entries, contextWindow);
	return estimateContextTokens(messages, usageStartIndex(entries, messages));
}

/** Whether a context of this size lies above the compaction threshold. */
export function shouldCompact(contextTokens: number, compaction: ModelCompaction): boolean {
	return contextTokens > compaction.threshold;
}

// ============================================================================
// Cut point detection
// ============================================================================

/** Estimates the rendered message, including replayed reasoning metadata. */
export function estimateTokens(message: AgentMessage): number {
	return convertToLlm([message]).reduce((sum, rendered) => sum + estimateMessageTokens(rendered), 0);
}

function isCutPointMessage(message: AgentMessage): boolean {
	switch (message.role) {
		case "user":
		case "assistant":
		case "custom":
		case "compactionSummary":
			return true;
		case "toolResult":
			return false;
	}
	return false;
}

function isTurnStartMessage(message: AgentMessage): boolean {
	switch (message.role) {
		case "user":
		case "custom":
		case "compactionSummary":
			return true;
		case "assistant":
		case "toolResult":
			return false;
	}
	return false;
}

function isTurnStartEntry(entry: ContextLogEntry): boolean {
	return entry.kind === "message" && isTurnStartMessage(entry.message);
}

/** User-like or assistant messages, never a tool result, since it must follow its call. */
function findValidCutPoints(entries: ContextLogEntry[], startIndex: number, endIndex: number): number[] {
	const cutPoints: number[] = [];
	for (let i = startIndex; i < endIndex; i++) {
		const entry = entries[i];
		if (entry.kind === "message" && isCutPointMessage(entry.message)) {
			cutPoints.push(i);
		}
	}
	return cutPoints;
}

/** The user-like message that starts the turn containing the given index, or -1. */
export function findTurnStartIndex(entries: ContextLogEntry[], entryIndex: number, startIndex: number): number {
	for (let i = entryIndex; i >= startIndex; i--) {
		if (isTurnStartEntry(entries[i])) {
			return i;
		}
	}
	return -1;
}

export interface CutPointResult {
	/** Index of first entry to keep */
	firstKeptEntryIndex: number;
	/** Index of user message that starts the turn being split, or -1 if not splitting */
	turnStartIndex: number;
	/** Whether this cut splits a turn (cut point is not a user message) */
	isSplitTurn: boolean;
}

/** The valid cut point that keeps about `keepRecentTokens` of the entries between `startIndex` and `endIndex`, counted from the newest. */
export function findCutPoint(
	entries: ContextLogEntry[],
	startIndex: number,
	endIndex: number,
	keepRecentTokens: number,
): CutPointResult {
	const cutPoints = findValidCutPoints(entries, startIndex, endIndex);

	if (cutPoints.length === 0) {
		return { firstKeptEntryIndex: startIndex, turnStartIndex: -1, isSplitTurn: false };
	}

	const suffixTokens = new Map<number, number>();
	let accumulatedTokens = 0;
	for (let index = endIndex - 1; index >= startIndex; index--) {
		const entry = entries[index];
		if (entry.kind === "message") accumulatedTokens += estimateTokens(entry.message);
		suffixTokens.set(index, accumulatedTokens);
	}
	const cutIndex = cutPoints.find((index) => suffixTokens.get(index)! <= keepRecentTokens) ?? cutPoints.at(-1)!;

	const cutEntry = entries[cutIndex];
	const startsTurn = isTurnStartEntry(cutEntry);
	const turnStartIndex = startsTurn ? -1 : findTurnStartIndex(entries, cutIndex, startIndex);

	return {
		firstKeptEntryIndex: cutIndex,
		turnStartIndex,
		isSplitTurn: !startsTurn && turnStartIndex !== -1,
	};
}

// ============================================================================
// Summarization
// ============================================================================

const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

const UPDATE_SUMMARIZATION_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- PRESERVE exact file paths, function names, and error messages
- If something is no longer relevant, you may remove it

Use this EXACT format:

## Goal
[Preserve existing goals, add new ones if the task expanded]

## Constraints & Preferences
- [Preserve existing, add new ones discovered]

## Progress
### Done
- [x] [Include previously done items AND newly completed items]

### In Progress
- [ ] [Current work - update based on progress]

### Blocked
- [Current blockers - remove if resolved]

## Key Decisions
- **[Decision]**: [Brief rationale] (preserve all previous, add new)

## Next Steps
1. [Update based on current state]

## Critical Context
- [Preserve important context, add new if needed]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

function createSummarizationOptions(
	model: Model<any>,
	maxTokens: number,
	apiKey: string | undefined,
	headers: Record<string, string> | undefined,
	env: Record<string, string> | undefined,
	signal: AbortSignal | undefined,
	thinkingLevel: ThinkingLevel | undefined,
): SimpleStreamOptions {
	const outputBudget = Math.min(maxTokens + reasoningReserve(model, thinkingLevel), model.maxTokens > 0 ? model.maxTokens : Infinity);
	const options: SimpleStreamOptions = { maxTokens: outputBudget, signal, apiKey, headers, env };
	if (model.reasoning && thinkingLevel && thinkingLevel !== "off") {
		options.reasoning = thinkingLevel;
	}
	return options;
}

async function completeSummarization(
	model: Model<any>,
	context: Context,
	options: SimpleStreamOptions,
	streamFn?: StreamFn,
): Promise<AssistantMessage> {
	if (!streamFn) {
		return completeSimple(model, context, options);
	}
	const stream = await streamFn(model, context, options);
	return stream.result();
}

export const SUMMARIZATION_WINDOW_FRACTION = 0.9;
export const SUMMARIZATION_REQUEST_RESERVE_TOKENS = 256;
const attachmentTokens = (parts: UserAttachment[]): number => parts.reduce((sum, part) => sum + estimateTextAndImageContentTokens([part]), 0);

async function summarizeInChunks(
	messages: AgentMessage[],
	model: Model<any>,
	options: SimpleStreamOptions,
	prompt: string,
	previousSummary: string | undefined,
	name: string,
	streamFn?: StreamFn,
): Promise<string> {
	const inputBudget = Math.floor((model.contextWindow - (options.maxTokens ?? 0)) * SUMMARIZATION_WINDOW_FRACTION)
		- SUMMARIZATION_REQUEST_RESERVE_TOKENS;
	const wrap = (conversation: string, previous?: string) => `<conversation>\n${conversation}\n</conversation>\n\n`
		+ (previous ? `<previous-summary>\n${previous}\n</previous-summary>\n\nMerge this checkpoint with the next conversation chunk.\n\n` : "") + prompt;
	const fixedTokens = estimateTextTokens(SUMMARIZATION_SYSTEM_PROMPT) + estimateTextTokens(wrap("", "checkpoint"));
	if (inputBudget <= fixedTokens + 128) throw new Error("The model window is too small for the summarization instructions and output budget.");
	const available = inputBudget - fixedTokens;
	const previousBudget = Math.floor(available / 3);
	const conversationBudget = available - previousBudget;
	const llmMessages = convertToLlm(messages);
	const chunks: { text: string; attachments: UserAttachment[] }[] = [];
	let chunk = { text: "", attachments: [] as UserAttachment[] };
	for (const message of llmMessages) {
		let text = serializeConversation([message]);
		const attachments = collectUserAttachments([message]);
		const mediaTokens = attachmentTokens(attachments);
		const includeMedia = mediaTokens + estimateTextTokens(text) <= conversationBudget;
		const omittedMedia = !includeMedia && attachments.length > 0;
		if (omittedMedia) text += "\n[Attachments omitted from this summary request to fit the model window; originals remain in the journal.]";
		text = boundedText(text, conversationBudget * CHARS_PER_TOKEN, `Message truncated for summarization${omittedMedia ? "; attachments omitted" : ""}; originals remain in the journal.`);
		const selected = includeMedia ? attachments : [];
		const used = estimateTextTokens(chunk.text) + attachmentTokens(chunk.attachments);
		if (used + estimateTextTokens(text) + (includeMedia ? mediaTokens : 0) + 1 > conversationBudget && chunk.text) {
			chunks.push(chunk);
			chunk = { text: "", attachments: [] };
		}
		chunk.text += `${chunk.text ? "\n\n" : ""}${text}`;
		chunk.attachments.push(...selected);
	}
	if (chunk.text || chunks.length === 0) chunks.push(chunk);
	let summary = previousSummary;
	for (const part of chunks) {
		options.signal?.throwIfAborted();
		const previous = summary ? boundedText(summary, previousBudget * CHARS_PER_TOKEN, "Previous summary truncated to fit the model window.") : undefined;
		const context: Context = {
			systemPrompt: SUMMARIZATION_SYSTEM_PROMPT,
			messages: [{ role: "user", content: [{ type: "text", text: wrap(part.text, previous) }, ...part.attachments], timestamp: Date.now() }],
		};
		const requestTokens = estimateTextTokens(SUMMARIZATION_SYSTEM_PROMPT) + estimateTextTokens(wrap(part.text, previous)) + attachmentTokens(part.attachments);
		if (requestTokens > inputBudget) throw new Error("The summarization request exceeds its bounded input budget.");
		const response = await completeSummarization(model, context, options, streamFn);
		summary = completedSummary(response, name, model.contextWindow);
	}
	return summary!;
}

/**
 * Generate a summary of the conversation using the LLM.
 * If previousSummary is provided, uses the update prompt to merge.
 */
export async function generateSummary(
	currentMessages: AgentMessage[],
	model: Model<any>,
	summaryTokens: number,
	apiKey: string | undefined,
	headers?: Record<string, string>,
	signal?: AbortSignal,
	customInstructions?: string,
	previousSummary?: string,
	thinkingLevel?: ThinkingLevel,
	streamFn?: StreamFn,
	env?: Record<string, string>,
): Promise<string> {
	const maxTokens = Math.min(summaryTokens, model.maxTokens > 0 ? model.maxTokens : Number.POSITIVE_INFINITY);

	// Use update prompt if we have a previous summary, otherwise initial prompt
	let basePrompt = previousSummary ? UPDATE_SUMMARIZATION_PROMPT : SUMMARIZATION_PROMPT;
	if (customInstructions) {
		basePrompt = `${basePrompt}\n\nAdditional focus: ${customInstructions}`;
	}

	basePrompt += `\n\nUse at most ${maxTokens} tokens for the summary text; the output allowance also includes reasoning.`;
	const completionOptions = createSummarizationOptions(model, maxTokens, apiKey, headers, env, signal, thinkingLevel);
	return summarizeInChunks(currentMessages, model, completionOptions, basePrompt, previousSummary, "Summarization", streamFn);
}

export class CompactionError extends Error {
	readonly reason: string;
	constructor(message: string, reason: string) {
		super(message);
		this.reason = reason;
	}
}

export function compactionFailureReason(error: unknown): string {
	if (error instanceof CompactionError) return error.reason;
	const message = error instanceof Error ? error.message : String(error);
	return /[{}\[\]]/.test(message) ? "the compaction request failed." : message.replace(/\s+/g, " ").slice(0, 140);
}

function completedSummary(response: AssistantMessage, name: string, contextWindow: number): string {
	if (response.stopReason !== "stop") {
		const reason = response.stopReason === "length" ? "the summary reached the output token limit (length)."
			: isContextOverflow(response, contextWindow) ? "the summary request exceeded the model context window."
			: isRetryableAssistantError(response) ? "the summary provider is temporarily unavailable."
			: response.stopReason === "aborted" ? "the summary request was aborted."
			: "the summary request was rejected by the provider.";
		throw new CompactionError(`${name} failed: ${response.errorMessage || `incomplete response (${response.stopReason})`}`, reason);
	}
	const text = response.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
	if (!text.trim()) throw new CompactionError(`${name} failed: the model returned an empty summary.`, "the model returned an empty summary.");
	return text;
}

// ============================================================================
// Compaction Preparation
// ============================================================================

export interface CompactionPreparation {
	/** Id of the first entry to keep */
	firstKeptId: string;
	/** Messages that will be summarized and discarded */
	messagesToSummarize: AgentMessage[];
	/** Messages that will be turned into turn prefix summary (if splitting) */
	turnPrefixMessages: AgentMessage[];
	/** Whether this is a split turn (cut point in middle of turn) */
	isSplitTurn: boolean;
	tokensBefore: number;
	/** Summary from previous compaction, for iterative update */
	previousSummary?: string;
	/** File operations extracted from messagesToSummarize */
	fileOps: FileOperations;
	compaction: ModelCompaction;
	retainedToolResultIds: string[];
	contextNotes?: string;
}

export function prepareInstructionCompaction(entries: ContextLogEntry[], firstKeptId: string, compaction: ModelCompaction): CompactionPreparation {
	const cut = entries.findIndex((entry) => entry.id === firstKeptId);
	if (cut < 1) throw new Error("Instruction compaction needs history before the opening input.");
	const history = entries.slice(0, cut);
	const messages = contextMessages(history);
	return {
		firstKeptId, messagesToSummarize: messages, turnPrefixMessages: [], isSplitTurn: false,
		tokensBefore: estimateContextUsage(entries).tokens, fileOps: extractFileOperations(messages, latestCompaction(history)),
		compaction, retainedToolResultIds: [],
	};
}

/** Where the active history starts: at the latest compaction's first kept entry, else behind that compaction. */
function activeHistoryStart(entries: readonly ContextLogEntry[]): number {
	const previous = latestCompaction(entries);
	if (!previous) return 0;
	const firstKeptEntryIndex = entries.findIndex((entry) => entry.id === previous.firstKeptId);
	return firstKeptEntryIndex >= 0 ? firstKeptEntryIndex : entries.lastIndexOf(previous) + 1;
}

/** A masking step must free at least this share of the request estimate, so that it repays its prompt-cache invalidation within a few requests. */
export const MASKING_MIN_GAIN_FRACTION = 1 / 8;

/** Tool results of the active history before the recent part a compaction would keep, neither masked yet nor excluded. */
export function maskableToolResults(entries: ContextLogEntry[], keepRecentTokens: number, excluded: ReadonlySet<string>): string[] {
	const start = activeHistoryStart(entries);
	const { firstKeptEntryIndex } = findCutPoint(entries, start, entries.length, keepRecentTokens);
	return entries.slice(start, firstKeptEntryIndex).flatMap((entry) => entry.kind === "message" && entry.message.role === "toolResult"
		&& !entry.original && !excluded.has(entry.id) ? [entry.id] : []);
}

export interface CompactionRetention {
	toolResultIds: readonly string[];
	contextNotes?: string;
	firstKeptId?: string;
}

/** Prepares a compaction of the whole context log; undefined when there is nothing to summarize. */
export function prepareCompaction(
	entries: ContextLogEntry[],
	compaction: ModelCompaction,
	retention?: CompactionRetention,
): CompactionPreparation | undefined {
	if (entries.length > 0 && entries[entries.length - 1].kind === "compaction") {
		return undefined;
	}

	const previous = latestCompaction(entries);
	const boundaryStart = activeHistoryStart(entries);
	const boundaryEnd = entries.length;

	const messages = contextMessages(entries);
	const tokensBefore = estimateContextTokens(messages, usageStartIndex(entries, messages)).tokens;

	const retainedIds = new Set(retention?.toolResultIds ?? []);
	const results = contextToolResults(entries);
	const retainedResults = results.filter((result) => retainedIds.has(result.entryId));
	if (retainedResults.length !== retainedIds.size) throw new Error("Compaction retention names an unknown tool result.");
	const retentionTokens = retainedResults.reduce((sum, result) => sum + estimateTokens(retainedToolResultMessage(result)), 0);
	const notesTokens = Math.ceil((retention?.contextNotes?.length ?? 0) / 4);
	const recentBudget = compaction.keepRecentTokens - retentionTokens - notesTokens;
	if (recentBudget < 1) throw new Error("Retained tool results and recovery notes exceed the recent context budget.");
	const forcedIndex = retention?.firstKeptId === undefined ? -1 : entries.findIndex((entry) => entry.id === retention.firstKeptId);
	if (retention?.firstKeptId !== undefined && (forcedIndex < boundaryStart || !isTurnStartEntry(entries[forcedIndex])))
		throw new Error("The compaction continuation must name an active user-like message.");
	const cutPoint = forcedIndex < 0 ? findCutPoint(entries, boundaryStart, boundaryEnd, recentBudget) : {
		firstKeptEntryIndex: forcedIndex, turnStartIndex: -1, isSplitTurn: false,
	};
	const firstKeptEntry = entries[cutPoint.firstKeptEntryIndex];
	if (!firstKeptEntry) {
		return undefined;
	}

	const historyEnd = cutPoint.isSplitTurn ? cutPoint.turnStartIndex : cutPoint.firstKeptEntryIndex;

	const messagesToSummarize: AgentMessage[] = [];
	for (let i = boundaryStart; i < historyEnd; i++) {
		const msg = messageOf(entries[i]);
		if (msg) messagesToSummarize.push(msg);
	}

	const turnPrefixMessages: AgentMessage[] = [];
	if (cutPoint.isSplitTurn) {
		for (let i = cutPoint.turnStartIndex; i < cutPoint.firstKeptEntryIndex; i++) {
			const msg = messageOf(entries[i]);
			if (msg) turnPrefixMessages.push(msg);
		}
	}

	if (messagesToSummarize.length === 0 && turnPrefixMessages.length === 0) {
		return undefined;
	}

	const fileOps = extractFileOperations(messagesToSummarize, previous);
	if (cutPoint.isSplitTurn) {
		for (const msg of turnPrefixMessages) {
			extractFileOpsFromMessage(msg, fileOps);
		}
	}

	return {
		firstKeptId: firstKeptEntry.id,
		messagesToSummarize,
		turnPrefixMessages,
		isSplitTurn: cutPoint.isSplitTurn,
		tokensBefore,
		previousSummary: previous?.summary,
		fileOps,
		compaction,
		retainedToolResultIds: retainedResults.filter((result) => entries.findIndex((entry) => entry.id === result.entryId) < cutPoint.firstKeptEntryIndex).map((result) => result.entryId),
		...(retention?.contextNotes ? { contextNotes: retention.contextNotes } : {}),
	};
}

// ============================================================================
// Main compaction function
// ============================================================================

const TURN_PREFIX_SUMMARIZATION_PROMPT = `This is the PREFIX of a turn that was too large to keep. The SUFFIX (recent work) is retained.

Summarize the prefix to provide context for the retained suffix:

## Original Request
[What did the user ask for in this turn?]

## Early Progress
- [Key decisions and work done in the prefix]

## Context for Suffix
- [Information needed to understand the retained recent work]

Be concise. Focus on what's needed to understand the kept suffix.`;

/** Summarizes a prepared compaction; the caller records the result. */
export async function compact(
	preparation: CompactionPreparation,
	model: Model<any>,
	apiKey: string | undefined,
	headers?: Record<string, string>,
	customInstructions?: string,
	signal?: AbortSignal,
	thinkingLevel?: ThinkingLevel,
	streamFn?: StreamFn,
	env?: Record<string, string>,
): Promise<CompactionResult> {
	const {
		firstKeptId,
		messagesToSummarize,
		turnPrefixMessages,
		isSplitTurn,
		tokensBefore,
		previousSummary,
		fileOps,
		compaction,
	} = preparation;

	// Generate summaries and merge into one
	let summary: string;

	if (isSplitTurn && turnPrefixMessages.length > 0 && compaction.summaryTokens > 1 && !(previousSummary && messagesToSummarize.length === 0)) {
		const historyResult =
			messagesToSummarize.length > 0
				? await generateSummary(
						messagesToSummarize,
						model,
						compaction.summaryTokens - turnPrefixTokens(compaction.summaryTokens),
						apiKey,
						headers,
						signal,
						customInstructions,
						previousSummary,
						thinkingLevel,
						streamFn,
						env,
					)
				: previousSummary ?? "No prior history.";
		const turnPrefixResult = await generateTurnPrefixSummary(
			turnPrefixMessages,
			model,
			turnPrefixTokens(compaction.summaryTokens),
			apiKey,
			headers,
			env,
			signal,
			thinkingLevel,
			streamFn,
		);
		// Merge into single summary
		summary = `${historyResult}\n\n---\n\n**Turn Context (split turn):**\n\n${turnPrefixResult}`;
	} else {
		// Just generate history summary
		summary = await generateSummary(
			[...messagesToSummarize, ...turnPrefixMessages],
			model,
			compaction.summaryTokens,
			apiKey,
			headers,
			signal,
			customInstructions,
			previousSummary,
			thinkingLevel,
			streamFn,
			env,
		);
	}

	const { readFiles, modifiedFiles } = computeFileLists(fileOps);
	summary += formatFileOperations(readFiles, modifiedFiles);
	if (preparation.contextNotes) summary += `\n\n${preparation.contextNotes}`;

	return {
		summary,
		firstKeptId,
		tokensBefore,
		readFiles,
		modifiedFiles,
		...(preparation.retainedToolResultIds.length > 0 ? { retainedToolResultIds: preparation.retainedToolResultIds } : {}),
	};
}

/**
 * Generate a summary for a turn prefix (when splitting a turn).
 */
async function generateTurnPrefixSummary(
	messages: AgentMessage[],
	model: Model<any>,
	budgetTokens: number,
	apiKey: string | undefined,
	headers?: Record<string, string>,
	env?: Record<string, string>,
	signal?: AbortSignal,
	thinkingLevel?: ThinkingLevel,
	streamFn?: StreamFn,
): Promise<string> {
	const maxTokens = Math.min(budgetTokens, model.maxTokens > 0 ? model.maxTokens : Number.POSITIVE_INFINITY);
	return summarizeInChunks(messages, model, createSummarizationOptions(model, maxTokens, apiKey, headers, env, signal, thinkingLevel),
		`${TURN_PREFIX_SUMMARIZATION_PROMPT}\n\nUse at most ${maxTokens} tokens for the summary text; the output allowance also includes reasoning.`, undefined, "Turn prefix summarization", streamFn);
}
