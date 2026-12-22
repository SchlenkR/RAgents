import type { ClaudeError } from "./errors.ts";
import type { JsonObject } from "./json.ts";

export interface FileHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  /** Each line starts with a space, "-", or "+". */
  readonly lines: readonly string[];
}

export interface FileChange {
  readonly path: string;
  readonly kind: "created" | "modified";
  /** Empty when Claude Code reports no diff, as for the edits of a subagent. */
  readonly hunks: readonly FileHunk[];
}

export interface TodoItem {
  readonly id: string;
  readonly text: string;
  readonly status: "pending" | "in_progress" | "completed";
}

export interface QuestionOption {
  readonly label: string;
  readonly description: string;
}

export interface Question {
  readonly text: string;
  readonly header: string;
  readonly options: readonly QuestionOption[];
  readonly multiple: boolean;
}

/** The chosen labels or a free text for each question, under the text of the question. */
export type Answers = Readonly<Record<string, string>>;

/** A rule that Claude Code offers so that it does not ask again; the destination says where it would be kept. */
export interface PermissionSuggestion {
  readonly type: string;
  readonly destination: string;
  readonly mode?: string;
  readonly behavior?: string;
  readonly rules?: readonly { readonly toolName: string; readonly ruleContent?: string }[];
  readonly directories?: readonly string[];
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** What a subagent did names the tool call that started it as its parent. */
interface Part {
  readonly parentToolCallId?: string;
}

export type ClaudeEvent =
  /** The first prompt, until a turn ends and Claude Code has saved a better title. */
  | { readonly type: "title"; readonly title: string }
  /** The conversation was cleared; it goes on empty under a new id. */
  | { readonly type: "sessionReplaced"; readonly sessionId: string }
  | { readonly type: "permissionModeChanged"; readonly mode: string }
  /** Claude Code also starts turns on its own, such as after a background subagent. */
  | { readonly type: "turnStarted"; readonly at: string; readonly model?: string }
  /** Claude Code took up a message, at the start of a turn or within the running one. */
  | { readonly type: "userMessage"; readonly id: string; readonly text: string; readonly at: string }
  /** Texts with the same partId belong together, in order. */
  | Part & { readonly type: "text"; readonly partId: string; readonly text: string }
  | Part & { readonly type: "thinking"; readonly partId: string; readonly text: string }
  | Part & { readonly type: "toolStarted"; readonly toolCallId: string; readonly name: string }
  | Part & { readonly type: "toolInput"; readonly toolCallId: string; readonly name: string; readonly input: JsonObject }
  | Part & { readonly type: "toolResult"; readonly toolCallId: string; readonly text: string; readonly isError: boolean }
  | Part & { readonly type: "fileChanged"; readonly toolCallId: string; readonly change: FileChange }
  | { readonly type: "todoList"; readonly items: readonly TodoItem[] }
  | { readonly type: "questionAsked"; readonly requestId: string; readonly toolCallId: string; readonly questions: readonly Question[] }
  /** Without answers the questions were dismissed. */
  | { readonly type: "questionClosed"; readonly requestId: string; readonly answers?: Answers }
  | {
      readonly type: "permissionAsked";
      readonly requestId: string;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: JsonObject;
      readonly title?: string;
      readonly description?: string;
      readonly reason?: string;
      /** Claude Code asks not to preselect the approval. */
      readonly defaultToNo: boolean;
      readonly suggestions: readonly PermissionSuggestion[];
    }
  | { readonly type: "permissionClosed"; readonly requestId: string; readonly allowed: boolean }
  | {
      readonly type: "subagentStarted";
      readonly subagentId: string;
      readonly toolCallId?: string;
      readonly name: string;
      readonly description: string;
      readonly background: boolean;
    }
  | { readonly type: "subagentProgress"; readonly subagentId: string; readonly description: string }
  | { readonly type: "subagentEnded"; readonly subagentId: string; readonly status: "completed" | "failed" | "stopped"; readonly summary: string }
  | { readonly type: "turnEnded"; readonly outcome: "completed" | "cancelled"; readonly usage?: Usage }
  | { readonly type: "turnEnded"; readonly outcome: "failed"; readonly error: ClaudeError; readonly usage?: Usage }
  /** The last event; with an error when Claude Code stopped by itself. */
  | { readonly type: "closed"; readonly error?: ClaudeError };
