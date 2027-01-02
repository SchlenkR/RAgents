import type { SessionHolder } from "./session-holders.ts";

export type ClaudeErrorCode =
  | "claude-not-found"
  | "folder-not-found"
  | "session-not-found"
  | "not-logged-in"
  | "start-failed"
  | "stopped"
  | "in-use"
  | "turn-failed"
  | "refused"
  | "request-closed";

export class ClaudeError extends Error {
  constructor(readonly code: ClaudeErrorCode, message: string) {
    super(message);
    this.name = "ClaudeError";
  }
}

/** Another process has the session open. */
export class SessionInUse extends ClaudeError {
  constructor(readonly holder: SessionHolder, message: string) {
    super("in-use", message);
  }
}

export const notLoggedIn = (): ClaudeError =>
  new ClaudeError("not-logged-in", "Claude Code is not logged in. Run claude in a terminal, log in there, and try again.");

export const withoutKeys = (text: string): string => text.replace(/sk-ant-[\w-]+/g, "[removed]");
