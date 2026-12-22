import { serviceToken, type ToolScope } from "@ragents/engine";
import type { WorkspaceAccessLevel } from "../contract.js";

export interface RunSecurityPolicy {
  readonly level: WorkspaceAccessLevel;
  readonly restricted: boolean;
}

export const runSecurityPolicyToken = serviceToken<(runId: string) => RunSecurityPolicy>("ragents.workspace.run-security");

export interface ToolCallClearance {
  /** The level the call was judged at; it must not run at another one. */
  readonly level: WorkspaceAccessLevel;
  /** The call passed only because the strict rule reaches its paths, so it has to stay within that rule. */
  readonly withinStrict: boolean;
}

/** Judges a tool call before it runs and throws if it must not; only a run with auto access checks anything. */
export type ToolCallCheck = (scope: ToolScope, toolCallId: string, tool: string, input: object) => Promise<ToolCallClearance>;

export const toolCallCheckToken = serviceToken<ToolCallCheck>("ragents.workspace.tool-call-check");

/** A read-only server folder that a plugin adds to the Files view. */
export interface RunFolder {
  readonly id: string;
  readonly label: string;
  /** Needed besides `runs.read`; without it the folder is missing for the viewer. */
  readonly readRight: string;
  /** Undefined leaves the folder out for this run. */
  readonly directoryFor: (runId: string) => string | undefined;
  /** The line above the tree, instead of the path on the server. */
  readonly describe: (runId: string) => string | Promise<string>;
}

export interface RunFolders {
  register: (folder: RunFolder) => void;
}

export const runFoldersToken = serviceToken<RunFolders>("ragents.workspace.run-folders");
