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
