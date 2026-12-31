import { stripVTControlCharacters } from "node:util";
import type { ClaudeEvent, PermissionSuggestion } from "./events.ts";
import { objectFrom, objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";

export interface PermissionMode {
  readonly id: string;
  readonly name: string;
}

export type PermissionDecision =
  | { readonly allow: true; readonly suggestions?: readonly PermissionSuggestion[] }
  | { readonly allow: false; readonly message?: string };

/** Claude Code reports only the current mode. bypassPermissions needs a start option of its own, and dontAsk refuses without a word. */
const PERMISSION_MODES: readonly PermissionMode[] = [
  { id: "default", name: "Manual" },
  { id: "acceptEdits", name: "Accept edits" },
  { id: "plan", name: "Plan" },
  { id: "auto", name: "Auto" },
];

export const isOfferedMode = (id: string): boolean => PERMISSION_MODES.some((mode) => mode.id === id);

export const permissionModesWith = (current: string): readonly PermissionMode[] =>
  isOfferedMode(current) ? PERMISSION_MODES : [...PERMISSION_MODES, { id: current, name: current }];

/** The same suggestions, kept only until the session ends instead of in a settings file. */
export const forSession = (suggestions: readonly PermissionSuggestion[]): readonly PermissionSuggestion[] =>
  suggestions.map((suggestion) => ({ ...suggestion, destination: "session" }));

const suggestionFrom = (value: JsonObject): PermissionSuggestion => {
  const mode = textFrom(value.mode);
  const behavior = textFrom(value.behavior);
  return {
    type: textFrom(value.type) ?? "",
    destination: textFrom(value.destination) ?? "",
    ...mode === undefined ? {} : { mode },
    ...behavior === undefined ? {} : { behavior },
    ...Array.isArray(value.rules) ? {
      rules: objectsFrom(value.rules).map((rule) => {
        const ruleContent = textFrom(rule.ruleContent);
        return { toolName: textFrom(rule.toolName) ?? "", ...ruleContent === undefined ? {} : { ruleContent } };
      }),
    } : {},
    ...Array.isArray(value.directories) ? { directories: textsFrom(value.directories) } : {},
  };
};

export const permissionEvent = (requestId: string, request: JsonObject): ClaudeEvent => {
  const title = textFrom(request.title);
  const description = textFrom(request.description);
  const reason = textFrom(request.decision_reason);
  const remembers = request.suppress_always_allow_rule !== true && request.auto_mode_unchecked !== true;
  return {
    type: "permissionAsked",
    requestId,
    toolCallId: textFrom(request.tool_use_id) ?? "",
    toolName: textFrom(request.tool_name) ?? "",
    input: objectFrom(request.input),
    ...title === undefined ? {} : { title },
    ...description === undefined ? {} : { description },
    ...reason === undefined ? {} : { reason: stripVTControlCharacters(reason) },
    defaultToNo: request.default_to_no === true,
    suggestions: remembers ? objectsFrom(request.permission_suggestions).map(suggestionFrom) : [],
  };
};
