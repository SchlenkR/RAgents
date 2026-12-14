import {
  serviceToken,
  type AccessContext,
  type Orchestration,
  type PluginHost,
  type ServiceToken,
} from "@ragents/engine";
import type { ModelRuntime } from "@ragents/agent";
import type { PreparedExecutorContribution } from "@ragents/workspace-executor";
import type { SessionWorkspace } from "./workspace-runtime.js";
import type { RunManagement } from "./global-chat.js";

export const runGuardToken: ServiceToken<(runId: string) => void> = serviceToken("host.run-guard");

/** Every path from outside into a run's workspace (files, processes, language servers) checks run and access with this: a run that only its owner operates shows its workspace only to that owner. */
export const workspaceGuardToken: ServiceToken<(access: AccessContext, runId: string) => void> = serviceToken("host.workspace-guard");

/** Every path that shows a run's content inside another run, such as a display of its app, checks access with this as the message layer checks reading: rights, ownership or a share, and a usable run; a foreign run fails like a nonexistent one. */
export const runReadGuardToken: ServiceToken<(access: AccessContext, runId: string) => void> = serviceToken("host.run-read-guard");

export const runWorkspaceProviderToken: ServiceToken<(runId: string) => Promise<SessionWorkspace>> =
  serviceToken("host.run-workspaces");

export const secretEnvNamesToken: ServiceToken<() => readonly string[]> = serviceToken("host.secret-env-names");

export const runtimeProviderToken: ServiceToken<() => Orchestration> = serviceToken("host.runtime-provider");

export const userAccessToken: ServiceToken<(userId: string | null) => AccessContext> = serviceToken("host.user-access");

export const runOwnerAccessToken: ServiceToken<(runId: string) => AccessContext> = serviceToken("host.run-owner-access");

/** The address at which this server offers its API, e.g. http://127.0.0.1:4710; none without HTTP (stdio only). */
export const hostAddressToken: ServiceToken<() => string | undefined> = serviceToken("host.address");

/** The executor contributions of this profile's bundles, built for the server; every executor of the server carries them, every workstation the same ones. */
export const executorContributionsToken: ServiceToken<readonly PreparedExecutorContribution[]> = serviceToken("host.executor-contributions");

/** Who reads skills: an actor of a run, or the run itself without an acting actor, such as the display for its user. */
export interface SkillReader {
  readonly runId: string;
  readonly actorId?: string;
}

/** The skill folders under `@skills`: those of the actor, without one those every agent of the run has, without a reader every folder of the profile. */
export const skillFoldersToken: ServiceToken<(reader?: SkillReader) => Promise<readonly string[]>> = serviceToken("host.skill-folders");

export interface HostBridges {
  /** `deleting` lets a run pass that is being deleted, for the lookups its delete hooks still need. */
  ensureSession: (runId: string, options?: { deleting?: boolean }) => void;
  ensureWorkspaceAccess: (access: AccessContext, runId: string) => void;
  ensureRunReadable?: (access: AccessContext, runId: string) => void;
  runtime: () => Orchestration;
  sessionWorkspaceFor: (runId: string, signal?: AbortSignal) => Promise<SessionWorkspace>;
  sessions?: () => RunManagement;
  /** The server's one model runtime with the profile's providers and aliases. */
  modelRuntime?: () => Promise<ModelRuntime>;
  /** The engine's one skill resolution, the same for an agent's skill overview and its tools. */
  skillFolders?: (reader?: SkillReader) => Promise<readonly string[]>;
  apiBaseUrl?: string;
}

export type ProductProfileFactory = (bridges: HostBridges) => PluginHost;
