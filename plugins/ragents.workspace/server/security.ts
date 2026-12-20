import { DomainError, type AccessContext, type AgentContribution, type JsonValue, type StartOptionContext, type StartOptionContribution } from "@ragents/engine";
import { storedStartOption } from "@ragents/host/ragents/start-option-state.js";
import { bindingOf, type WorkspaceRunState } from "./binding.js";
import { WORKSPACE_ACCESS_OPTION_ID, WORKSPACE_BINDING_OPTION_ID, isWorkspaceAccessLevel, storedAccessLevel, storedWorkspaceBinding, workspaceAccessLevelSchema, type WorkspaceAccessLevel, type WorkspaceBinding } from "../contract.js";
import type { RunSecurityPolicy } from "./contract.js";
import { agentWorkspaceToolNames } from "./workspace-tool-naming.js";

export const accessLevelOf = (state: WorkspaceRunState | null): WorkspaceAccessLevel => {
  const value = storedStartOption(state, WORKSPACE_ACCESS_OPTION_ID);
  if (value === undefined) return "strict";
  const level = storedAccessLevel(value);
  if (!level) throw new DomainError("workspace-access-invalid", "The stored access must be strict, auto or full.", 409);
  return level;
};

export const AUTO_ACCESS_UNCONFIGURED = "This server has no model that checks calls for Auto access (AUTO_ACCESS_MODEL in the ragents.workspace section).";

/** Auto and full access both lift the process sandbox, so they need the same permission. */
const unrestrictedReason = (force: boolean, access: AccessContext, binding: WorkspaceBinding): string | null =>
  binding.machine !== "server" ? null
    : force ? "The server requires strict access."
      : !access.can("*") ? "Auto and full access on the server require administrator permissions." : null;

export const assertAccessBinding = (level: string, force: boolean, access: AccessContext, binding: WorkspaceBinding): void => {
  const reason = level === "strict" ? null : unrestrictedReason(force, access, binding);
  if (reason) throw new DomainError("workspace-access-forbidden", `${reason} Switch the run to Strict or choose a workstation.`, 403);
};

export const securityPolicyFor = (force: boolean, access: AccessContext, state: WorkspaceRunState | null): RunSecurityPolicy => {
  const level = accessLevelOf(state);
  assertAccessBinding(level, force, access, bindingOf(state));
  return { level, restricted: level === "strict" };
};

const bindingFor = (context: StartOptionContext, state: WorkspaceRunState | null): WorkspaceBinding =>
  storedWorkspaceBinding(context.values?.[WORKSPACE_BINDING_OPTION_ID]) ?? bindingOf(state);

export const accessStartOption = (
  force: boolean,
  accessFor: (userId: string | null) => AccessContext,
  stateFor: (runId: string) => WorkspaceRunState | null,
  changed?: (runId: string) => Promise<void>,
  platformFor: (binding: WorkspaceBinding, owner: string | null) => string | undefined = () => undefined,
  workstationDefault: WorkspaceAccessLevel = "strict",
  autoAvailable = false,
): StartOptionContribution => ({
  id: WORKSPACE_ACCESS_OPTION_ID,
  schema: workspaceAccessLevelSchema,
  selectable: () => true,
  changeable: true,
  defaultValue: (context) => bindingFor(context, null).machine === "server" ? "strict" : workstationDefault,
  accept: (value, context) => {
    if (!isWorkspaceAccessLevel(value)) throw new DomainError("workspace-access-invalid", "Access must be strict, auto or full.", 400);
    if (value === "auto" && !autoAvailable) throw new DomainError("workspace-auto-access-unconfigured", AUTO_ACCESS_UNCONFIGURED, 409);
    const state = stateFor(context.runId);
    if (state && state.ownerUserId !== context.userId) {
      throw new DomainError("workspace-access-owner", "Only the run's owner may change its access.", 403);
    }
    assertAccessBinding(value, force, accessFor(state ? state.ownerUserId : context.userId), bindingFor(context, state));
    return value;
  },
  describe: (_value, context): JsonValue => {
    const state = stateFor(context.runId);
    const binding = bindingFor(context, state);
    const reason = state && state.ownerUserId !== context.userId ? "Only the run's owner may change its access."
      : unrestrictedReason(force, accessFor(state ? state.ownerUserId : context.userId), binding);
    return {
      kind: "workspace-access",
      machine: binding.machine === "server" ? "server" : "workstation",
      commandIsolation: commandIsolationFor(binding.machine !== "server", platformFor(binding, state ? state.ownerUserId : context.userId)),
      autoAvailable,
      unrestrictedDisabledReason: reason,
    };
  },
  ownerOnly: (value) => value === "auto" || value === "full",
  ...(changed ? { changed: async (_value: JsonValue, { runId }: StartOptionContext) => changed(runId) } : {}),
});

export const commandIsolationFor = (workstation: boolean, platform: string | undefined): "isolated" | "unsupported" | "unknown" =>
  !workstation || platform === "darwin" || platform === "linux" ? "isolated" : platform === "win32" ? "unsupported" : "unknown";

const autoAccessDescription = (workstation: boolean): string =>
  `Auto access on ${workstation ? "the workstation" : "the server"}: file tools and commands reach everything this account reaches, without an OS sandbox. `
  + (workstation ? "Commands inherit the workstation environment, including secrets, after local confirmation. " : "The server environment keeps its safe allowlist. ")
  + "Before a command, an MCP tool or a file access outside the working folder runs, a check compares the call with the user's messages. "
  + "It stops what changes, publishes or deletes something shared, reads credentials or destroys files, unless a user message asks for exactly that. "
  + "Make such a call only if the user asked for its effect; otherwise propose it in your answer. What the user asked for needs no further question and no request_access. A stopped call did not run: its owner sees it with Allow and Deny, and the decision arrives as a new message. "
  + "Go on with what does not depend on it, or end your turn and say what is waiting. Never reach the same effect another way.";

export const accessDescription = (level: WorkspaceAccessLevel, workstation: boolean, platform?: string): string => {
  if (level === "auto") return autoAccessDescription(workstation);
  if (level === "full") return `Full access on ${workstation ? "the workstation" : "the server"}: file tools accept every path and commands run without an OS sandbox. ${workstation ? "Commands inherit the workstation environment, including secrets, after local confirmation." : "The server environment keeps its safe allowlist."}`;
  const files = "The machine's read and write rule allows reads outside blocked homes, temporary folders and application data, plus the run's allowed folders and granted paths; writes are limited to the run's writable folders and write grants.";
  if (!workstation) return `Strict access on the server: ${files} Commands use the server process sandbox, a per-run package cache, the safe environment allowlist and the host's network policy.`;
  const isolation = commandIsolationFor(true, platform);
  const commands = isolation === "isolated" ? "Commands are isolated by the workstation OS sandbox."
    : isolation === "unsupported" ? "Commands are not isolated on this machine; the file rule applies to file tools only."
      : "The workstation's platform is unavailable; commands cannot run until it reconnects and reports its platform.";
  return `Strict access on the workstation: ${files} Secrets are removed from the inherited environment, which keeps only toolchain, locale, and terminal variables. ${commands} Network access is unrestricted, including loopback and the local network.`;
};

export const accessNoteContribution = (
  stateFor: (runId: string) => WorkspaceRunState | null,
  revisionFor: (runId: string) => number = () => 0,
  initialRevisionFor: (runId: string) => number = revisionFor,
  platformFor: (binding: WorkspaceBinding, owner: string | null) => string | undefined = () => undefined,
): AgentContribution => ({
  id: "ragents.workspace.access-note",
  beforeModelCall: ({ runId }, call) => {
    if (call.toolNames && !call.toolNames.some((name) => agentWorkspaceToolNames.includes(name))) return undefined;
    const state = stateFor(runId);
    const level = accessLevelOf(state);
    const marker = revisionFor(runId);
    const current = { level, revision: marker };
    if (JSON.stringify(call.kept) === JSON.stringify(current)) return undefined;
    call.keep(current);
    if (call.kept === undefined && marker === initialRevisionFor(runId)) return undefined;
    const binding = bindingOf(state);
    return `Run access changed. ${accessDescription(level, binding.machine !== "server", platformFor(binding, state?.ownerUserId ?? null))}`;
  },
});
