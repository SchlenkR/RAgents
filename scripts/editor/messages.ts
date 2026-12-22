import path from "node:path";
import { parseChatAttachments, type ChatAttachmentInput } from "@schlenkr/quassel/events";

export const DISPLAY_TEXT_LIMIT = 16_384;
const PROMPT_TEXT_LIMIT = 65_536;

export const boundedText = (text: string, limit = DISPLAY_TEXT_LIMIT): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 16)}\n[... truncated]`;

/** Embedded text as the model reads it: named and fenced, whatever it contains. */
export const quotedResource = (name: string, content: string): string => {
  const text = boundedText(content);
  const ticks = Math.max(3, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length + 1));
  const fence = "`".repeat(ticks);
  return `Resource ${JSON.stringify(name)}:\n${fence}\n${text}\n${fence}`;
};

export const checkedMessage = (parts: readonly string[], attachments: readonly ChatAttachmentInput[]): { text: string; attachments: ChatAttachmentInput[] } => {
  const text = parts.filter(Boolean).join("\n\n");
  if (text.length > PROMPT_TEXT_LIMIT) throw new Error(`Prompt text exceeds ${PROMPT_TEXT_LIMIT} characters.`);
  if (!text.trim() && attachments.length === 0) throw new Error("The prompt needs text or an attachment.");
  return { text, attachments: parseChatAttachments(attachments) };
};

export type EditorToolKind = "read" | "edit" | "execute" | "search" | "fetch" | "think" | "other";

export const toolKind = (name: string): EditorToolKind => {
  if (name === "read" || name.endsWith("_read")) return "read";
  if (name === "write" || name === "edit" || name.endsWith("_edit")) return "edit";
  if (/^(bash|typescript_eval|actor_program_.*|script_tool_.*)$/.test(name)) return "execute";
  if (/search|grep|glob|find/.test(name)) return "search";
  if (/fetch|browse|navigate/.test(name)) return "fetch";
  if (name === "todo_write") return "think";
  return "other";
};

export const toolInput = (text: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
};

export const filePath = (cwd: string, input: Record<string, unknown>): string | undefined => {
  const file = input.file_path ?? input.path;
  return typeof file === "string" && !file.startsWith("@") ? path.resolve(cwd, file) : undefined;
};
