import { ClaudeError, notLoggedIn, withoutKeys } from "./errors.ts";
import type { ClaudeEvent, TodoItem, Usage } from "./events.ts";
import { fileChangeFrom } from "./file-change.ts";
import { numberFrom, objectFrom, objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";
import { promptText } from "./prompt-text.ts";
import { todosAfter } from "./todo-list.ts";

interface ToolCall {
  readonly name: string;
  readonly input: JsonObject;
}

const partOf = (parentToolCallId: string | undefined) => parentToolCallId === undefined ? {} : { parentToolCallId };

const resultText = (content: unknown): string =>
  textFrom(content) ?? objectsFrom(content).flatMap((block) => block.type === "text" ? [textFrom(block.text) ?? ""] : []).join("\n");

const usageFrom = (value: unknown): { readonly usage?: Usage } => {
  const usage = objectFrom(value);
  return Object.keys(usage).length ? {
    usage: {
      inputTokens: numberFrom(usage.input_tokens),
      outputTokens: numberFrom(usage.output_tokens),
      cacheReadTokens: numberFrom(usage.cache_read_input_tokens),
      cacheWriteTokens: numberFrom(usage.cache_creation_input_tokens),
    },
  } : {};
};

const subagentStatus = (status: unknown) => status === "completed" || status === "failed" ? status : "stopped";

/** Turns the messages of Claude Code into events; what it does not know, it skips. */
export class EventReader {
  readonly #calls = new Map<string, ToolCall>();
  readonly #started = new Set<string>();
  readonly #streamed = new Set<string>();
  readonly #streaming = new Map<string | undefined, string>();
  readonly #subagents = new Set<string>();
  #failure: string | undefined;

  constructor(private sessionId: string, private permissionMode: string | undefined, private todos: readonly TodoItem[] = []) {}

  read(message: JsonObject): readonly ClaudeEvent[] {
    switch (message.type) {
      case "system": return this.#system(message);
      case "stream_event": return this.#delta(message);
      case "assistant": return this.#assistant(message);
      case "user": return this.#user(message);
      case "result": return [this.#turnEnd(message)];
      default: return [];
    }
  }

  #system(message: JsonObject): readonly ClaudeEvent[] {
    const subagentId = textFrom(message.task_id) ?? "";
    switch (message.subtype) {
      case "init": return this.#turnStart(message);
      case "status": return this.#modeChange(message.permissionMode);
      case "task_started": {
        const name = textFrom(message.subagent_type);
        if (name === undefined) return [];
        this.#subagents.add(subagentId);
        const toolCallId = textFrom(message.tool_use_id);
        return [{
          type: "subagentStarted",
          subagentId,
          ...toolCallId === undefined ? {} : { toolCallId },
          name,
          description: textFrom(message.description) ?? "",
          background: message.is_backgrounded === true,
        }];
      }
      case "task_progress":
        return this.#subagents.has(subagentId) ? [{ type: "subagentProgress", subagentId, description: textFrom(message.description) ?? "" }] : [];
      case "task_notification":
        return this.#subagents.delete(subagentId)
          ? [{ type: "subagentEnded", subagentId, status: subagentStatus(message.status), summary: textFrom(message.summary) ?? "" }]
          : [];
      default: return [];
    }
  }

  #modeChange(value: unknown): readonly ClaudeEvent[] {
    const mode = textFrom(value);
    if (mode === undefined || mode === this.permissionMode) return [];
    this.permissionMode = mode;
    return [{ type: "permissionModeChanged", mode }];
  }

  #turnStart(message: JsonObject): readonly ClaudeEvent[] {
    this.#failure = undefined;
    const sessionId = textFrom(message.session_id) ?? this.sessionId;
    const replaced = sessionId !== this.sessionId;
    this.sessionId = sessionId;
    if (replaced) this.todos = [];
    const model = textFrom(message.model);
    return [
      ...replaced ? [{ type: "sessionReplaced", sessionId } as const] : [],
      ...this.#modeChange(message.permissionMode),
      { type: "turnStarted", at: textFrom(message.timestamp) ?? new Date().toISOString(), ...model === undefined ? {} : { model } },
    ];
  }

  #turnEnd(message: JsonObject): ClaudeEvent {
    this.#streamed.clear();
    const usage = usageFrom(message.usage);
    if (textFrom(message.terminal_reason)?.startsWith("aborted")) return { type: "turnEnded", outcome: "cancelled", ...usage };
    if (message.is_error !== true) return { type: "turnEnded", outcome: "completed", ...usage };
    return { type: "turnEnded", outcome: "failed", error: this.#turnError(message), ...usage };
  }

  #turnError(message: JsonObject): ClaudeError {
    if (this.#failure === "authentication_failed") return notLoggedIn();
    const reasons = [textFrom(message.result) ?? "", ...textsFrom(message.errors)].filter((text) => text && !text.startsWith("[ede_diagnostic]"));
    const cause = textFrom(message.terminal_reason) ?? textFrom(message.subtype) ?? "unknown";
    return new ClaudeError("turn-failed", withoutKeys(reasons.join("\n")) || `Claude Code ended the turn with an error (${cause}).`);
  }

  #delta(message: JsonObject): readonly ClaudeEvent[] {
    const event = objectFrom(message.event);
    const parent = textFrom(message.parent_tool_use_id);
    switch (event.type) {
      case "message_start": {
        const id = textFrom(objectFrom(event.message).id) ?? "";
        this.#streaming.set(parent, id);
        this.#streamed.add(id);
        return [];
      }
      case "content_block_start": {
        const block = objectFrom(event.content_block);
        return block.type === "tool_use" ? this.#toolStart(block, parent) : [];
      }
      case "content_block_delta": {
        const delta = objectFrom(event.delta);
        const messageId = this.#streaming.get(parent);
        // Who joins in the middle of a message gets it whole when it is complete.
        if (messageId === undefined) return [];
        const partId = `${messageId}:${numberFrom(event.index)}`;
        if (delta.type === "text_delta") return this.#text("text", partId, delta.text, parent);
        return delta.type === "thinking_delta" ? this.#text("thinking", partId, delta.thinking, parent) : [];
      }
      default: return [];
    }
  }

  #text(type: "text" | "thinking", partId: string, value: unknown, parent: string | undefined): readonly ClaudeEvent[] {
    const text = textFrom(value);
    return text ? [{ type, partId, text, ...partOf(parent) }] : [];
  }

  #toolStart(block: JsonObject, parent: string | undefined): readonly ClaudeEvent[] {
    const toolCallId = textFrom(block.id) ?? "";
    if (this.#started.has(toolCallId)) return [];
    this.#started.add(toolCallId);
    return [{ type: "toolStarted", toolCallId, name: textFrom(block.name) ?? "", ...partOf(parent) }];
  }

  #assistant(message: JsonObject): readonly ClaudeEvent[] {
    const parent = textFrom(message.parent_tool_use_id);
    const failure = textFrom(message.error);
    if (failure !== undefined) {
      if (parent === undefined) this.#failure = failure;
      return [];
    }
    const content = objectFrom(message.message);
    const streamed = this.#streamed.has(textFrom(content.id) ?? "");
    return objectsFrom(content.content).flatMap((block, index) => {
      if (block.type === "tool_use") return this.#toolInput(block, parent);
      if (streamed) return [];
      const partId = `${textFrom(message.uuid) ?? ""}:${index}`;
      if (block.type === "text") return this.#text("text", partId, block.text, parent);
      return block.type === "thinking" ? this.#text("thinking", partId, block.thinking, parent) : [];
    });
  }

  #toolInput(block: JsonObject, parent: string | undefined): readonly ClaudeEvent[] {
    const toolCallId = textFrom(block.id) ?? "";
    const call = { name: textFrom(block.name) ?? "", input: objectFrom(block.input) };
    this.#calls.set(toolCallId, call);
    return [...this.#toolStart(block, parent), { type: "toolInput", toolCallId, ...call, ...partOf(parent) }];
  }

  #user(message: JsonObject): readonly ClaudeEvent[] {
    const { content } = objectFrom(message.message);
    if (message.isReplay === true) {
      const text = promptText(content);
      return text === undefined || text.startsWith("<local-command-")
        ? []
        : [{ type: "userMessage", id: textFrom(message.uuid) ?? "", text, at: textFrom(message.timestamp) ?? new Date().toISOString() }];
    }
    const results = objectsFrom(content).filter((block) => block.type === "tool_result");
    const output = results.length === 1 ? objectFrom(message.tool_use_result) : {};
    const created = objectsFrom(message.tool_result_meta).some((meta) => meta.write_kind === "create");
    return results.flatMap((result) => this.#toolResult(result, output, created, textFrom(message.parent_tool_use_id)));
  }

  #toolResult(result: JsonObject, output: JsonObject, created: boolean, parent: string | undefined): readonly ClaudeEvent[] {
    const toolCallId = textFrom(result.tool_use_id) ?? "";
    const isError = result.is_error === true;
    const call = this.#calls.get(toolCallId);
    this.#calls.delete(toolCallId);
    this.#started.delete(toolCallId);
    const ended: ClaudeEvent = { type: "toolResult", toolCallId, text: resultText(result.content), isError, ...partOf(parent) };
    if (!call || isError) return [ended];
    const change = fileChangeFrom(call.name, call.input, output, created);
    const items = parent === undefined ? todosAfter(this.todos, call.name, call.input, output) : undefined;
    if (items) this.todos = items;
    return [
      ended,
      ...change ? [{ type: "fileChanged", toolCallId, change, ...partOf(parent) } as const] : [],
      ...items ? [{ type: "todoList", items } as const] : [],
    ];
  }
}
