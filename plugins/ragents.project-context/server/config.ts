import path from "node:path";
import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import type { Settings } from "../contract.js";

const keys = [
  "USER_DIRECTORY", "INSTRUCTIONS", "INSTRUCTION_FILES", "AGENTS_FILES", "MODE", "RULES", "ON_ACCESS",
  "IMPORT_ROOTS", "MEMORY_READ", "MEMORY_WRITE", "MEMORY_ROOT", "MEMORY_DIRECTORY", "INBOX",
  "INDEX_LINES", "INDEX_BYTES", "PINNED", "FILE_CHARS", "START_CHARS",
] as const;
type Key = typeof keys[number];
export const descriptors = keys.map((key) => ({ key: `PROJECT_CONTEXT_${key}`, source: "environment" } as const));

export const settingsFrom = (env = declaredEnvironment("ragents.project-context", descriptors)): Settings => {
  const value = (key: Key) => env.optional(`PROJECT_CONTEXT_${key}`);
  const invalid = (key: Key, reason: string): never => { throw new Error(`PROJECT_CONTEXT_${key} ${reason}`); };
  const enabled = (key: Key) => {
    const raw = value(key) ?? "1";
    if (raw !== "1" && raw !== "0") invalid(key, "must be boolean (1 or 0)");
    return raw === "1";
  };
  const count = (key: Key, fallback: number, min = 1) => {
    const raw = value(key) ?? String(fallback);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min)
      invalid(key, `must be an integer of at least ${min}`);
    return Number(raw);
  };
  const directory = (key: Key, raw: string) => {
    if (raw.includes("\0") || !(path.posix.isAbsolute(raw) || /^[a-z]:[\\/]/i.test(raw) || raw === "~" || raw.startsWith("~/")))
      invalid(key, "needs an absolute directory or a home-relative path starting with ~/");
    return raw;
  };
  const optionalDirectory = (key: Key, fallback = "null") => {
    const raw = value(key) ?? fallback;
    return raw === "null" || (key === "USER_DIRECTORY" && !raw) ? null : directory(key, raw);
  };
  const relative = (key: Key, file: string) => {
    if (!file.trim() || file === "null" || /^[{[]/.test(file) || file.split("/").some((part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part)))
      invalid(key, "needs a relative path with no empty, . or .. segments");
    return file;
  };
  const list = (key: Key, fallback: string[]) => {
    const raw = value(key);
    if (raw === undefined) return fallback;
    if (!raw.startsWith("[")) return invalid(key, "must be a list of strings");
    try { return env.list(`PROJECT_CONTEXT_${key}`); }
    catch (error) { return invalid(key, String(error)); }
  };
  const files = (key: Key, fallback: string[]) => {
    const names = list(key, fallback);
    if (!names.length) invalid(key, "must contain at least one file");
    return names.map((file) => relative(key, file));
  };
  const mode = value("MODE") ?? "claude-md-or-agents-md";
  if (mode !== "claude-md-or-agents-md" && mode !== "claude-md-and-agents-md" && mode !== "claude-md")
    return invalid("MODE", "must be claude-md-or-agents-md, claude-md-and-agents-md or claude-md");
  const inbox = relative("INBOX", value("INBOX") ?? "ragents-inbox");
  if (inbox.includes("/") || inbox.toLowerCase() === "memory.md") invalid("INBOX", "needs one folder name");
  const userDirectory = value("USER_DIRECTORY") === undefined ? undefined : optionalDirectory("USER_DIRECTORY");
  const memoryRoot = optionalDirectory("MEMORY_ROOT");
  const memoryDirectory = optionalDirectory("MEMORY_DIRECTORY");
  const memory = userDirectory !== null || !!(memoryDirectory || memoryRoot);
  return {
    ...(userDirectory === undefined ? {} : { userDirectory }), mode, inbox, memoryRoot, memoryDirectory,
    instructions: enabled("INSTRUCTIONS"),
    instructionFiles: files("INSTRUCTION_FILES", ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"]),
    agentsFiles: files("AGENTS_FILES", ["AGENTS.md", ".claude/AGENTS.md"]),
    rules: enabled("RULES"),
    onAccess: enabled("ON_ACCESS"),
    importRoots: list("IMPORT_ROOTS", []).map((root) => directory("IMPORT_ROOTS", root)),
    memoryRead: enabled("MEMORY_READ") && memory,
    memoryWrite: enabled("MEMORY_WRITE") && memory,
    indexLines: count("INDEX_LINES", 200),
    indexBytes: count("INDEX_BYTES", 25_000),
    pinned: count("PINNED", 4, 0),
    fileChars: count("FILE_CHARS", 40_000),
    startChars: count("START_CHARS", 100_000),
  };
};
