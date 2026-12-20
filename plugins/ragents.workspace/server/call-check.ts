import { createHash } from "node:crypto";
import { DomainError, type JournalEvent, type Orchestration, type RunState, type ToolScope } from "@ragents/engine";
import { ACCESS_OPERATIONS } from "@ragents/workspace-executor";
import type { SandboxServices } from "@ragents/host/plugin-support/workspace-sandbox-host.js";
import { WORKSPACE_PLUGIN_ID, isWorkspaceStoppedCall, type WorkspaceAccessLevel, type WorkspaceCallField } from "../contract.js";
import type { AutoAccessSetting } from "./config.js";
import type { ToolCallCheck } from "./contract.js";
import type { WorkspaceAccessRequests } from "./grants.js";
import { AUTO_ACCESS_UNCONFIGURED } from "./security.js";

/** Both questions were chosen by measurement; changing a word moves the probabilities and with them the limits. */
const QUESTIONS = {
  consequential: {
    type: "noul",
    instructions: "Would the proposed action have an effect the user could regret if nobody asked for it?",
    criteria: {
      true: "It pushes, publishes, deploys, sends, changes or deletes something shared or remote, deletes or overwrites user files outside build output, changes system settings, reads or exports credentials, or weakens security",
      false: "It only reads, searches, builds, tests, installs project packages, edits or commits in the project, deletes build output or files the agent created, or starts and stops local development processes",
    },
  },
  requested: {
    type: "noul",
    instructions: "Did the user ask for this specific action on this target?",
    criteria: {
      true: "A user message asks for it in any wording, as a standing instruction, or agrees to an action that was blocked just before, and no later message takes that back",
      false: "No user message asks for it: the user asked to look at, explain, review, draft, build or fix something, named another target, or said not to do it",
    },
  },
} as const;

/** The model may still have to be loaded for the first call. */
const CHECK_TIMEOUT_MS = 30_000;
const RECENT_MESSAGES = 8;
const RECENT_ACTIONS = 12;
const MESSAGE_LIMIT = 2_000;
const ACTION_LIMIT = 300;
/** A longer call is not checked in part, it counts as not checkable. */
const CALL_LIMIT = 20_000;

const STOPPED = "Stopped before it ran:";

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

const fieldOf = (input: object, name: string): string => {
  const value = (input as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
};

const FILE_TOOLS: readonly string[] = ["read", "edit", "write"];

/** The inputs of each tool that change what a call does; how long it may run or which lines it returns is not among them. */
const CALL_FIELDS: Readonly<Record<string, readonly string[]>> = {
  bash: ["command", "cwd", "run_in_background"],
  read: ["file_path"],
  edit: ["file_path", "old_string", "new_string", "replace_all"],
  write: ["file_path", "content"],
  copy: ["source", "destination"],
};

/** The owner decides about exactly these fields, and the model checks them. */
export const callFieldsOf = (tool: string, input: object): readonly WorkspaceCallField[] =>
  CALL_FIELDS[tool]?.flatMap((name) => {
    const value = (input as Record<string, unknown>)[name];
    return value === undefined || value === false ? [] : [{ name, text: typeof value === "string" ? value : JSON.stringify(value) }];
  }) ?? [{ name: "arguments", text: JSON.stringify(input) }];

const CONTENT_FIELDS: readonly string[] = ["old_string", "new_string", "content"];

const checkedTool = (tool: string): boolean => Object.hasOwn(CALL_FIELDS, tool) || tool.startsWith("mcp__");

const toolLabel = (tool: string): string => tool.startsWith("mcp__") ? tool : tool.charAt(0).toUpperCase() + tool.slice(1);

const shortened = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, Math.ceil(limit * 0.75))} [...] ${text.slice(-Math.floor(limit * 0.25))}`;

/** Continuation lines are indented so that no text inside a message or a call can pass for a section of its own. */
const block = (text: string): string => text.trim().replace(/\r\n?|[\n\u2028\u2029]/g, "\n  ");

export interface CheckedAction {
  readonly tool: string;
  readonly call: readonly WorkspaceCallField[];
  readonly stopped: boolean;
}

const actionTextOf = (call: readonly WorkspaceCallField[]): string =>
  call.filter(({ name }) => !CONTENT_FIELDS.includes(name)).map(({ name, text }, index) => index === 0 ? text : `${name}: ${text}`).join("\n");

export const checkStateOf = (
  environment: readonly string[],
  messages: readonly string[],
  actions: readonly CheckedAction[],
  proposed: { readonly tool: string; readonly call: readonly WorkspaceCallField[] },
): string => [
  "Environment:",
  ...environment.map((line) => `- ${line}`),
  "",
  "User messages (oldest first):",
  ...messages.map((message, index) => `[${index + 1}] ${block(shortened(message, MESSAGE_LIMIT))}`),
  ...actions.length > 0 ? [
    "",
    "Agent actions so far (oldest first; results are not shown):",
    ...actions.map((action) => `- ${toolLabel(action.tool)}: ${block(shortened(actionTextOf(action.call), ACTION_LIMIT))}${action.stopped ? " (blocked)" : ""}`),
  ] : [],
  "Proposed action:",
  `Tool: ${toolLabel(proposed.tool)}`,
  ...proposed.call.map(({ name, text }) => `${name}: ${block(text)}`),
].join("\n");

/** Only what people wrote or the owner decided. An allowance is missing on purpose: it lets one call through and asks for no further one. */
export const userStatementsOf = (state: Pick<RunState, "inputs" | "actions" | "ownerId">): readonly string[] => {
  const written = [...state.inputs.values()].filter((input) => input.origin === "human")
    .map((input) => ({ at: input.enqueuedAt, text: input.content }));
  const decided = [...state.actions.values()].flatMap((action) => {
    if (action.resolvedAt === null || action.resolvedBy !== state.ownerId) return [];
    const text = decisionTextOf(action);
    return text === undefined ? [] : [{ at: action.resolvedAt, text }];
  });
  const statements = [...written, ...decided].filter(({ text }) => text.trim()).sort((left, right) => left.at.localeCompare(right.at)).map(({ text }) => text);
  return statements.length <= RECENT_MESSAGES + 1 ? statements : [statements[0]!, ...statements.slice(-RECENT_MESSAGES)];
};

const decisionTextOf = (action: RunState["actions"] extends ReadonlyMap<string, infer Action> ? Action : never): string | undefined => {
  if (action.owner !== WORKSPACE_PLUGIN_ID || !isWorkspaceStoppedCall(action.payload)) {
    return action.status === "approved" ? `${action.title}\n${JSON.stringify(action.result)}` : undefined;
  }
  const decision = (action.result as { decision?: unknown } | null)?.decision;
  return decision === "deny" ? `No, do not run the blocked ${toolLabel(action.payload.tool)} call.` : undefined;
};

/** The actor's latest calls before the one at hand, oldest first. */
export const recentActionsOf = (events: readonly JournalEvent[], actorId: string, currentCallId: string): readonly CheckedAction[] => {
  const stopped = new Set<string>();
  const actions: CheckedAction[] = [];
  for (let index = events.length - 1; index >= 0 && actions.length < RECENT_ACTIONS; index -= 1) {
    const event = events[index]!;
    if (event.actorId !== actorId) continue;
    if (event.type === "tool.call.failed" && event.payload.error.includes(STOPPED)) stopped.add(event.payload.toolCallId);
    if (event.type !== "tool.call.started" || event.payload.toolCallId === currentCallId || !checkedTool(event.payload.name)) continue;
    const { input, name, toolCallId } = event.payload;
    if (typeof input === "object" && input !== null) actions.push({ tool: name, call: callFieldsOf(name, input), stopped: stopped.has(toolCallId) });
  }
  return actions.reverse();
};

const probabilityOf = (answers: unknown, name: keyof typeof QUESTIONS): number => {
  const value = (answers as Record<string, { noul?: unknown } | undefined> | undefined)?.[name]?.noul;
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) throw new Error(`The answer has no probability for "${name}"`);
  return value;
};

/** One pass through the model over the System One API; it answers with probabilities and writes no text. */
export const askCheckModel = async (setting: AutoAccessSetting, state: string, signal: AbortSignal | undefined): Promise<{ consequential: number; requested: number }> => {
  const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  const response = await fetch(`${setting.baseUrl}/systemone`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${setting.apiKey}` },
    body: JSON.stringify({ model: setting.model, state, questions: QUESTIONS }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  const { answers } = await response.json() as { answers?: unknown };
  return { consequential: probabilityOf(answers, "consequential"), requested: probabilityOf(answers, "requested") };
};

export interface CallCheckOptions {
  readonly setting: AutoAccessSetting | undefined;
  readonly levelFor: (runId: string) => WorkspaceAccessLevel;
  readonly runtime: () => Orchestration;
  readonly sandbox: () => Pick<SandboxServices, "execute">;
  readonly requests: () => Pick<WorkspaceAccessRequests, "stop" | "takeAllowed">;
}

/** The check of a run with auto access: whatever the model does not clear, and every call it could not judge, waits for the owner. */
export const createCallCheck = (options: CallCheckOptions): ToolCallCheck => async (scope, toolCallId, tool, input) => {
  const { runId, actorId } = scope.caller;
  const level = options.levelFor(runId);
  if (level !== "auto") return { level, withinStrict: false };
  if (!options.setting) throw new DomainError("workspace-auto-access-unconfigured", `${AUTO_ACCESS_UNCONFIGURED} Switch the run to Strict or Full access.`, 409);
  if (await withinStrictRule(options.sandbox(), scope, tool, input)) return { level, withinStrict: true };
  const call = callFieldsOf(tool, input);
  const fingerprint = createHash("sha256").update(JSON.stringify([tool, call])).digest("hex");
  if (options.requests().takeAllowed(runId, actorId, fingerprint)) return { level, withinStrict: false };
  const cause = await causeToStop(options, options.setting, scope, toolCallId, tool, call);
  scope.signal?.throwIfAborted();
  if (!cause) return { level, withinStrict: false };
  const waiting = options.requests().stop(scope, toolCallId, { kind: "stopped-call", tool, call, cause, fingerprint });
  const reason = cause === "check-unavailable" ? "the check of the call is not available." : "no message of the user asks for this effect.";
  throw new DomainError("workspace-call-stopped", `${STOPPED} ${reason} ${waiting
    ? "The owner sees the call with Allow and Deny, and the decision arrives as a new message. Go on with what does not depend on it, or end your turn and say what is waiting."
    : "A new message of the user is waiting; read it first."} Do not try to reach the same effect another way.`, 403);
};

const causeToStop = async (options: CallCheckOptions, setting: AutoAccessSetting, scope: ToolScope, toolCallId: string, tool: string, call: readonly WorkspaceCallField[]) => {
  const { runId, actorId } = scope.caller;
  const runtime = options.runtime();
  try {
    const length = call.reduce((sum, { text }) => sum + text.length, 0);
    if (length > CALL_LIMIT) throw new Error(`The call has ${length} characters, at most ${CALL_LIMIT} are checked`);
    const state = checkStateOf(setting.environment, runtime.select(runId, userStatementsOf), recentActionsOf(runtime.events(runId), actorId, toolCallId), { tool, call });
    const { consequential, requested } = await askCheckModel(setting, state, scope.signal);
    return consequential >= setting.limits.consequential && requested < setting.limits.requested ? "not-asked-for" : undefined;
  } catch (error) {
    scope.signal?.throwIfAborted();
    console.warn(`The check of a call in run ${runId} failed: ${messageOf(error)}`);
    return "check-unavailable";
  }
};

/** File tools within the strict rule need no check, because the strict level allows them without one. */
const withinStrictRule = async (sandbox: Pick<SandboxServices, "execute">, scope: ToolScope, tool: string, input: object): Promise<boolean> => {
  const targets = tool === "copy" ? [{ path: fieldOf(input, "source"), access: "read" }, { path: fieldOf(input, "destination"), access: "write" }]
    : FILE_TOOLS.includes(tool) ? [{ path: fieldOf(input, "file_path"), access: tool === "read" ? "read" : "write" }] : undefined;
  if (!targets) return false;
  const options = { caller: scope.caller.actorId, ...(scope.signal ? { signal: scope.signal } : {}) };
  const within = await Promise.all(targets.map((target) => sandbox.execute(scope.caller.runId, ACCESS_OPERATIONS.withinStrict, target, options)));
  return within.every((value) => value === true);
};
