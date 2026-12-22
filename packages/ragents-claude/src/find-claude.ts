import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { ClaudeError } from "./errors.ts";

const PROGRAM = process.platform === "win32" ? "claude.exe" : "claude";

const isProgram = async (file: string): Promise<boolean> => {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

/** The user's own Claude Code: the named program, otherwise the first one on PATH. */
export const findClaude = async (claudePath: string | undefined, environment: NodeJS.ProcessEnv): Promise<string> => {
  if (claudePath !== undefined) {
    if (await isProgram(claudePath)) return claudePath;
    throw new ClaudeError("claude-not-found", `${claudePath} is not an executable file. Give the path of the claude program.`);
  }
  const folders = (environment.PATH ?? environment.Path ?? "").split(path.delimiter).filter(Boolean);
  for (const folder of folders) {
    const file = path.join(folder, PROGRAM);
    if (await isProgram(file)) return file;
  }
  throw new ClaudeError("claude-not-found", "Claude Code was not found on PATH. Install it from https://code.claude.com, or give the path of the claude program.");
};
