import path from "node:path";
import type { SessionEvent, ToolKind } from "@ragents/ahp";
import { textFrom, type JsonObject } from "../json.ts";

const TEXT_LIMIT = 16_384;
const KINDS: Readonly<Record<string, ToolKind>> = { Bash: "command", PowerShell: "command", Read: "read", Grep: "search", Glob: "search", WebSearch: "search" };
const SUBJECTS = ["description", "file_path", "notebook_path", "pattern", "query", "url", "skill"];

/** Shown as a question or as the to-do list, or of no interest to the user. */
export const NOT_SHOWN: ReadonlySet<string> = new Set(["AskUserQuestion", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "ToolSearch"]);
export const PLAN_TOOL = "ExitPlanMode";

export const bounded = (text: string): string => text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT)}\n[... truncated]`;

const shownSubject = (folder: string, subject: string): string => {
  if (!path.isAbsolute(subject)) return subject;
  const inside = path.relative(folder, subject);
  return inside && !inside.startsWith("..") ? inside : subject;
};

export const toolStarted = (id: string, name: string, input: JsonObject, folder: string): SessionEvent => {
  const kind = KINDS[name] ?? "other";
  const command = kind === "command" ? textFrom(input.command) : undefined;
  const subject = SUBJECTS.map((key) => textFrom(input[key])).find(Boolean) ?? command?.split("\n", 1)[0];
  return {
    type: "toolStarted",
    id,
    name,
    title: name === PLAN_TOOL ? "Carry out this plan" : subject === undefined ? name : `${name} ${shownSubject(folder, subject)}`,
    kind,
    input: bounded(command ?? (Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : "")),
  };
};
