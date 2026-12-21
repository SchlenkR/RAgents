import { jsonSchema, streamText, stepCountIs, type LanguageModelUsage, type ModelMessage, type ProviderMetadata } from "ai";
import { calculateCost, clampThinkingLevel } from "../models.ts";
import type { AssistantMessage, Context, Model, SimpleStreamOptions, StreamFunction, StreamOptions, ToolCall } from "../types.ts";
import { malformedToolCallDiagnostic, type MalformedToolCall } from "../utils/diagnostics.ts";
import { formatProviderError, normalizeProviderError } from "../utils/error-body.ts";
import { AssistantMessageEventStream } from "../utils/event-stream.ts";
import { parseStreamingJson, toolCallArgumentsOf } from "../utils/json-parse.ts";
import { getProviderEnvValue } from "../utils/provider-env.ts";
import { convertMessages } from "./ai-sdk-messages.ts";
import { createChatModel } from "./ai-sdk-transport.ts";
import { buildBaseOptions } from "./simple-options.ts";
import { ReasoningDetailsAccumulator } from "./reasoning-details.ts";

export interface OpenRouterOptions extends StreamOptions {
	toolChoice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } };
	reasoningEffort?: "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
}

export const stream: StreamFunction<"openai-completions", OpenRouterOptions> = (model, context, options) => {
	const events = new AssistantMessageEventStream();
	void runStream(model, context, options, events);
	return events;
};

async function runStream(model: Model<"openai-completions">, context: Context, options: OpenRouterOptions | undefined, events: AssistantMessageEventStream) {
	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
	};
	const controller = new AbortController();
	const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
	let idleTimer: ReturnType<typeof setTimeout> | undefined;
	let idleExpired = false;
	const argumentsById = new Map<string, string>();
	const rawTools = new Map<number, { id?: string; name?: string; input: string }>();
	const sentArguments = (id: string) => [...rawTools.values()].find((tool) => tool.id === id)?.input ?? argumentsById.get(id) ?? "";
	const restartIdleTimer = () => {
		clearTimeout(idleTimer);
		if (options?.timeoutMs === undefined) return;
		idleTimer = setTimeout(() => {
			idleExpired = true;
			controller.abort();
		}, options.timeoutMs);
	};
	try {
		const retention = options?.cacheRetention ?? (getProviderEnvValue("AGENT_CACHE_RETENTION", options?.env) === "long" ? "long" : "short");
		const sessionId = retention !== "none" ? options?.sessionId : undefined;
		const cacheControl = model.sdk === undefined && retention !== "none" ? explicitCacheControl(model, retention) : undefined;
		const messages = convertMessages(context, model, cacheControl);
		const effort = options?.reasoningEffort;
		const offEffort = model.thinkingLevelMap?.off;
		const reasoning: Reasoning = effort ? { effort: model.thinkingLevelMap?.[effort] ?? effort }
			: typeof offEffort === "string" ? { effort: offEffort } : { enabled: false };
		const useModelSuffix = model.sdk === "openai-compatible" && model.reasoning && model.compat?.thinkingFormat === "model-suffix";
		const modelId = useModelSuffix ? `${model.id}:${sentEffort(model, reasoning) ?? "off"}` : model.id;
		const chatModel = createChatModel(model, {
			...options,
			headers: { ...(model.sdk === undefined && sessionId ? { "x-session-id": sessionId } : {}), ...options?.headers },
			onPayload: async (payload, target) => {
				if (model.sdk === undefined) restoreReasoningDetails(payload as RequestBody, messages);
				applyRequestCompatibility(payload, model, cacheControl, reasoning);
				return options?.onPayload?.(payload, target);
			},
		}, modelId);
		const result = streamText({
			model: chatModel,
			instructions: messages.filter((message) => message.role === "system"),
			messages: messages.filter((message) => message.role !== "system"),
			tools: Object.fromEntries((context.tools ?? []).map((tool) => [tool.name, {
				description: tool.description,
				inputSchema: jsonSchema(tool.parameters, { validate: async (value) => ({ success: true as const, value }) }),
			}])),
			toolChoice: typeof options?.toolChoice === "object" ? { type: "tool", toolName: options.toolChoice.function.name } : options?.toolChoice,
			temperature: options?.temperature,
			maxOutputTokens: options?.maxTokens,
			maxRetries: options?.maxRetries ?? 0,
			streamRetries: 0,
			abortSignal: signal,
			stopWhen: stepCountIs(1),
			includeRawChunks: true,
			onError: () => {},
			providerOptions: useModelSuffix ? {} : providerOptionsOf(model, context, reasoning, sessionId),
		});
		const indices = new Map<string, number>();
		let rawThinkingIndex: number | undefined;
		let hasFinishReason = false;
		let finished = false;
		const receivedDetails = new ReasoningDetailsAccumulator();
		restartIdleTimer();
		for await (const part of result.fullStream) {
			restartIdleTimer();
			switch (part.type) {
				case "raw": {
					const chunk = part.rawValue as { id?: string; model?: string; choices?: Array<{ finish_reason?: string | null; delta?: {
						reasoning?: string; reasoning_content?: string; reasoning_text?: string; reasoning_details?: unknown[];
						tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
					} }> };
					if (chunk.id) output.responseId = chunk.id;
					if (chunk.model) output.responseModel = chunk.model;
					if (chunk.choices?.[0]?.finish_reason != null) hasFinishReason = true;
					// The sdk packages parse tool fragments and reasoning fields themselves.
					if (model.sdk !== undefined) break;
					const delta = chunk.choices?.[0]?.delta;
					if (delta?.reasoning_details) receivedDetails.add(delta.reasoning_details as Record<string, unknown>[]);
					for (const fragment of delta?.tool_calls ?? []) {
						const tool = rawTools.get(fragment.index) ?? { input: "" };
						tool.id ??= fragment.id;
						tool.name ??= fragment.function?.name;
						tool.input += fragment.function?.arguments ?? "";
						rawTools.set(fragment.index, tool);
						if (tool.id && tool.name && !indices.has(tool.id)) {
							const contentIndex = output.content.length;
							indices.set(tool.id, contentIndex);
							argumentsById.set(tool.id, "");
							output.content.push({ type: "toolCall", id: tool.id, name: tool.name, arguments: {} });
							events.push({ type: "toolcall_start", contentIndex, partial: output });
						}
					}
					const thinking = delta?.reasoning_content || delta?.reasoning_text;
					if (!thinking || delta?.reasoning || delta?.reasoning_details?.length) break;
					if (rawThinkingIndex === undefined) {
						rawThinkingIndex = output.content.length;
						output.content.push({ type: "thinking", thinking: "" });
						events.push({ type: "thinking_start", contentIndex: rawThinkingIndex, partial: output });
					}
					const block = output.content[rawThinkingIndex];
					if (block.type === "thinking") block.thinking += thinking;
					events.push({ type: "thinking_delta", contentIndex: rawThinkingIndex, delta: thinking, partial: output });
					break;
				}
				case "start-step":
					events.push({ type: "start", partial: output });
					break;
				case "text-start":
				case "reasoning-start": {
					const contentIndex = output.content.length;
					indices.set(part.id, contentIndex);
					output.content.push(part.type === "text-start" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
					events.push({ type: part.type === "text-start" ? "text_start" : "thinking_start", contentIndex, partial: output });
					break;
				}
				case "text-delta":
				case "reasoning-delta": {
					const contentIndex = requireIndex(indices, part.id);
					const block = output.content[contentIndex];
					if (block.type === "text") block.text += part.text;
					if (block.type === "thinking") block.thinking += part.text;
					events.push({ type: part.type === "text-delta" ? "text_delta" : "thinking_delta", contentIndex, delta: part.text, partial: output });
					break;
				}
				case "text-end":
				case "reasoning-end": {
					const contentIndex = requireIndex(indices, part.id);
					const block = output.content[contentIndex];
					if (block.type === "text") events.push({ type: "text_end", contentIndex, content: block.text, partial: output });
					if (block.type === "thinking") {
						const details = reasoningDetails(part.providerMetadata);
						if (details) block.thinkingSignature = JSON.stringify(details);
						events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
					}
					break;
				}
				case "tool-input-start": {
					if (indices.has(part.id)) break;
					const contentIndex = output.content.length;
					indices.set(part.id, contentIndex);
					argumentsById.set(part.id, "");
					output.content.push({ type: "toolCall", id: part.id, name: part.toolName, arguments: {} });
					events.push({ type: "toolcall_start", contentIndex, partial: output });
					break;
				}
				case "tool-input-delta": {
					const contentIndex = requireIndex(indices, part.id);
					const input = (argumentsById.get(part.id) ?? "") + part.delta;
					argumentsById.set(part.id, input);
					(output.content[contentIndex] as ToolCall).arguments = parseStreamingJson(input);
					events.push({ type: "toolcall_delta", contentIndex, delta: part.delta, partial: output });
					break;
				}
				case "tool-call": {
					const contentIndex = requireIndex(indices, part.toolCallId);
					const toolCall = output.content[contentIndex] as ToolCall;
					Object.assign(toolCall, toolCallArgumentsOf(sentArguments(part.toolCallId)));
					const details = reasoningDetails(part.providerMetadata);
					if (details) toolCall.thoughtSignature = JSON.stringify(details);
					events.push({ type: "toolcall_end", contentIndex, toolCall, partial: output });
					break;
				}
				case "finish-step": {
					output.responseId = part.response.id;
					output.responseModel = part.response.modelId;
					output.usage = convertUsage(part.usage, model);
					const details = reasoningDetails(part.providerMetadata);
					if (details) {
						const block = output.content.find((item) => item.type === "thinking");
						if (block) block.thinkingSignature = JSON.stringify(details);
						else {
							const tool = output.content.find((item) => item.type === "toolCall");
							if (tool) tool.thoughtSignature = JSON.stringify(details);
							else output.content.push({ type: "thinking", thinking: "", redacted: true, thinkingSignature: JSON.stringify(details) });
						}
					}
					break;
				}
				case "finish":
					if (part.finishReason === "stop") output.stopReason = "stop";
					else if (part.finishReason === "length") output.stopReason = "length";
					else if (part.finishReason === "tool-calls") output.stopReason = "toolUse";
					else throw new Error(`Provider finish_reason: ${part.rawFinishReason ?? part.finishReason}`);
					finished = true;
					break;
				case "abort": throw new Error(part.reason ?? "Request aborted");
				case "error": throw part.error;
			}
		}
		if (signal.aborted) throw new Error("Request aborted");
		if (!finished || !hasFinishReason) throw new Error("Provider stream ended without a finish reason");
		if (receivedDetails.details.length > 0) {
			for (const block of output.content) {
				if (block.type === "thinking") delete block.thinkingSignature;
				if (block.type === "toolCall") delete block.thoughtSignature;
			}
			const carrier = output.content.find((block) => block.type === "thinking" || block.type === "toolCall");
			const signature = JSON.stringify(receivedDetails.details);
			if (carrier?.type === "thinking") carrier.thinkingSignature = signature;
			else if (carrier?.type === "toolCall") carrier.thoughtSignature = signature;
			else output.content.push({ type: "thinking", thinking: "", redacted: true, thinkingSignature: signature });
		}
		if (rawThinkingIndex !== undefined) {
			const block = output.content[rawThinkingIndex];
			if (block.type === "thinking") events.push({ type: "thinking_end", contentIndex: rawThinkingIndex, content: block.thinking, partial: output });
		}
		events.push({ type: "done", reason: output.stopReason as "stop" | "length" | "toolUse", message: output });
	} catch (error) {
		controller.abort();
		output.stopReason = options?.signal?.aborted ? "aborted" : "error";
		const failure = idleExpired ? new Error(`Timeout: no data from the provider for ${options?.timeoutMs} ms`) : error;
		output.errorMessage = formatProviderError(normalizeProviderError(failure), model.provider === "relay" ? `Relay ${model.baseUrl}` : undefined);
		const code = errorCodeOf(failure);
		const reason = output.stopReason === "error" ? TOOL_CALL_ERROR_CODES.get(code as string) : undefined;
		if (reason) {
			const broken = output.content.find((block): block is ToolCall => block.type === "toolCall" && toolCallArgumentsOf(sentArguments(block.id)).invalidArguments !== undefined);
			const message = failure instanceof Error ? failure.message : output.errorMessage;
			output.diagnostics = [malformedToolCallDiagnostic({ reason, ...(broken ? { toolName: broken.name } : {}) }, { message, code: code as string })];
		}
		events.push({ type: "error", reason: output.stopReason, error: output });
	} finally {
		clearTimeout(idleTimer);
		events.end();
	}
}

/** Error codes with which a server rejects a response for a tool call whose arguments it could not parse or that was cut off. */
const TOOL_CALL_ERROR_CODES: ReadonlyMap<string, MalformedToolCall["reason"]> = new Map([
	["invalid_tool_call", "invalid"],
	["incomplete_tool_call", "incomplete"],
]);

/** The code of an error event in the stream, or of the error body of a rejected request. */
function errorCodeOf(error: unknown): unknown {
	const value = error as { code?: unknown; data?: { error?: { code?: unknown } } } | null | undefined;
	return value?.code ?? value?.data?.error?.code;
}

function requireIndex(indices: Map<string, number>, id: string): number {
	const index = indices.get(id);
	if (index === undefined) throw new Error(`Provider emitted a delta without a start: ${id}`);
	return index;
}

function reasoningDetails(metadata: ProviderMetadata | undefined) {
	const details = metadata?.openrouter?.reasoning_details;
	return Array.isArray(details) && details.length > 0 ? details : undefined;
}

type RawUsage = {
	total_tokens?: unknown;
	prompt_tokens_details?: { cache_write_tokens?: unknown } | null;
	completion_tokens_details?: { reasoning_tokens?: unknown } | null;
};

const countOf = (value: unknown): number | undefined => typeof value === "number" ? value : undefined;

function convertUsage(usage: LanguageModelUsage, model: Model<"openai-completions">): AssistantMessage["usage"] {
	// The Mistral package drops the reported reasoning tokens, and neither sdk package reads cache writes.
	const raw = model.sdk === undefined ? undefined : usage.raw as RawUsage | undefined;
	const cacheRead = usage.inputTokenDetails.cacheReadTokens ?? 0;
	const cacheWrite = usage.inputTokenDetails.cacheWriteTokens ?? countOf(raw?.prompt_tokens_details?.cache_write_tokens) ?? 0;
	const input = Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
	const output = usage.outputTokens ?? 0;
	const result = {
		input,
		output,
		cacheRead,
		cacheWrite,
		reasoning: usage.outputTokenDetails.reasoningTokens ?? countOf(raw?.completion_tokens_details?.reasoning_tokens) ?? 0,
		totalTokens: countOf((usage.raw as RawUsage | undefined)?.total_tokens) ?? usage.totalTokens ?? input + output + cacheRead + cacheWrite,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	calculateCost(model, result);
	return result;
}

type Reasoning = { effort: string } | { enabled: false };

/** Anthropic and Gemini cache only behind explicit breakpoints (Gemini's implicit cache misses after pauses); Gemini keeps a fixed 5-minute TTL. */
function explicitCacheControl(model: Model<"openai-completions">, retention: "short" | "long"): { type: "ephemeral"; ttl?: "1h" } | undefined {
	if (model.compat?.cacheControlFormat === "anthropic" || model.id.startsWith("anthropic/"))
		return { type: "ephemeral", ...(retention === "long" ? { ttl: "1h" as const } : {}) };
	if (model.id.startsWith("google/gemini")) return { type: "ephemeral" };
	return undefined;
}

type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]["providerOptions"]>;

/** The effort the request carries; none for a model without reasoning and for off without its own value. */
const sentEffort = (model: Model<"openai-completions">, reasoning: Reasoning): string | undefined =>
	model.reasoning && "effort" in reasoning ? reasoning.effort : undefined;

function providerOptionsOf(model: Model<"openai-completions">, context: Context, reasoning: Reasoning, sessionId: string | undefined): ProviderOptions {
	if (model.sdk === "mistral") return { mistral: sessionId ? { promptCacheKey: sessionId } : {} };
	if (model.sdk === "openai-compatible") {
		const effort = sentEffort(model, reasoning);
		return { openaiCompatible: effort === undefined ? {} : { reasoningEffort: effort } };
	}
	const hasPdf = context.messages.some((message) => message.role === "user" && Array.isArray(message.content)
		&& message.content.some((part) => part.type === "file" && part.mimeType === "application/pdf"));
	return { openrouter: {
		...(model.reasoning ? { reasoning } : {}),
		...(model.compat?.openRouterRouting ? { provider: { ...model.compat.openRouterRouting } } : {}),
		...(hasPdf ? { plugins: [{ id: "file-parser", pdf: { engine: "native" } }] } : {}),
	} };
}

type RequestBody = {
	messages: Array<{ role: string; reasoning?: string; reasoning_content?: string; reasoning_details?: unknown }>;
	tools?: Array<{ cache_control?: unknown }>;
	reasoning?: unknown;
	reasoning_effort?: string;
	chat_template_kwargs?: Record<string, unknown>;
};

function restoreReasoningDetails(body: RequestBody, messages: ModelMessage[]) {
	const assistants = messages.filter((message) => message.role === "assistant");
	let index = 0;
	for (const message of body.messages) {
		if (message.role !== "assistant") continue;
		const assistant = assistants[index++];
		const details = assistant?.providerOptions?.openrouter?.reasoning_details;
		if (details !== undefined) message.reasoning_details = details;
		if (assistant && Array.isArray(assistant.content)) {
			const text = assistant.content.flatMap((part) => part.type === "reasoning" ? [part.text] : []).join("");
			if (text) message.reasoning = text;
		}
	}
}

/** Qwen chat templates read thinking only from chat_template_kwargs and earlier thinking only as reasoning_content. */
function applyQwenChatTemplate(body: RequestBody, reasoning: Reasoning | undefined) {
	const effort = reasoning && "effort" in reasoning ? reasoning.effort : undefined;
	delete body.reasoning;
	body.chat_template_kwargs = { ...body.chat_template_kwargs, enable_thinking: effort !== undefined, preserve_thinking: true };
	if (effort === undefined) delete body.reasoning_effort;
	else body.reasoning_effort = effort;
	for (const message of body.messages) {
		if (message.role !== "assistant") continue;
		if (message.reasoning !== undefined) message.reasoning_content = message.reasoning;
		delete message.reasoning;
		delete message.reasoning_details;
	}
}

function applyRequestCompatibility(payload: unknown, model: Model<"openai-completions">, cacheControl: { type: "ephemeral"; ttl?: "1h" } | undefined, reasoning: Reasoning) {
	const body = payload as RequestBody;
	// The Mistral package sends reasoning_effort only as high or none and only for the models it lists.
	if (model.sdk === "mistral") {
		const effort = sentEffort(model, reasoning);
		if (effort !== undefined) body.reasoning_effort = effort;
		return;
	}
	if (model.compat?.requiresReasoningContentOnAssistantMessages) {
		for (const message of body.messages) {
			if (message.role === "assistant") message.reasoning_content = message.reasoning ?? message.reasoning_content ?? "";
		}
	}
	if (model.compat?.thinkingFormat === "qwen-chat-template") applyQwenChatTemplate(body, model.reasoning ? reasoning : undefined);
	if (model.sdk !== undefined) return;
	if (cacheControl && body.tools?.length) body.tools[body.tools.length - 1].cache_control = cacheControl;
	if (!body.tools && body.messages.some((message) => message.role === "tool")) body.tools = [];
	const marks = cacheMarksOf(body);
	if (marks > MAX_CACHE_MARKS) throw new Error(`The request carries ${marks} cache marks; Anthropic accepts at most ${MAX_CACHE_MARKS}.`);
}

const MAX_CACHE_MARKS = 4;

/** Counts cache_control blocks anywhere in the request body, as the provider counts them. */
export const cacheMarksOf = (value: unknown): number => {
	if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + cacheMarksOf(item), 0);
	if (!value || typeof value !== "object") return 0;
	return Object.entries(value).reduce((sum, [key, item]) => sum + (key === "cache_control" && item ? 1 : cacheMarksOf(item)), 0);
};

export const streamSimple: StreamFunction<"openai-completions", SimpleStreamOptions> = (model, context, options) => {
	// A model that cannot think off gets its lowest level, also when the caller asks for none.
	const reasoning = clampThinkingLevel(model, options?.reasoning ?? "off");
	return stream(model, context, {
		...buildBaseOptions(model, context, options, options?.apiKey),
		reasoningEffort: reasoning === "off" ? undefined : reasoning,
		toolChoice: (options as OpenRouterOptions | undefined)?.toolChoice,
	});
};
