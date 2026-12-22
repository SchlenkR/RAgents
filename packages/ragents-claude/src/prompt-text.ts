import { objectsFrom, textFrom } from "./json.ts";

const TAGGED_BLOCK = /^\s*<([\w-]+)>[\s\S]*<\/\1>\s*$/;
const TITLE_LENGTH = 80;

export const tagText = (text: string, tag: string): string | undefined =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim();

/** What the user typed, without the context blocks that editors and Claude Code add; undefined for a tool result. */
export const promptText = (content: unknown): string | undefined => {
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : objectsFrom(content);
  if (blocks.some((block) => block.type === "tool_result")) return undefined;
  const texts = blocks.flatMap((block) => block.type === "text" ? [textFrom(block.text) ?? ""] : []);
  const text = (texts.length > 1 ? texts.filter((entry) => !TAGGED_BLOCK.test(entry)) : texts).join("\n\n").trim();
  if (text.startsWith("<command-")) return [tagText(text, "command-name"), tagText(text, "command-args")].filter(Boolean).join(" ");
  if (text.startsWith("<bash-input>")) return `!${tagText(text, "bash-input") ?? ""}`;
  return text || (blocks.some((block) => block.type === "image") ? "[Image]" : "");
};

export const titleFrom = (prompt: string): string | undefined => {
  const line = prompt.split("\n").map((entry) => entry.trim()).find(Boolean);
  return line && line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 3).trimEnd()}...` : line;
};
