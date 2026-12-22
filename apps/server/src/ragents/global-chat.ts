import { serviceToken, type AccessContext, type CatalogModel, type DeliveredInput, type JournalEvent, type JsonValue, type ModelSelection, type Orchestration, type RunSharing, type RunView } from "@ragents/engine";
import type { GlobalRunPolicy } from "../api/rights.js";
import type { ChatUser, ListedSession, RunScriptListing, StartedScript } from "../chat-handler.js";

export interface GlobalChatPolicy {
  agent?: string;
  /** A user's coordinator; without sign-in (null) there is exactly one. */
  runIdFor: (userId: string | null) => string;
  /** Every id reserved for a coordinator, including one that no longer belongs to any access. */
  isCoordinator: (runId: string) => boolean;
  access?: { read: string; write: string };
  title: string;
  prompt: (toolNames: readonly string[]) => string;
  preparationPrompt?: string;
  toolNames: readonly string[];
  workspaceDirectory: (runId: string) => string;
  prepareWorkspace?: (directory: string, signal?: AbortSignal) => Promise<void>;
  /** One file <runId>.json per coordinator, as long as its conversation reset is not complete. */
  resetIntentDirectory?: string;
  inputContext?: (runtime: Orchestration, runId: string, value: unknown) => Promise<readonly string[]>;
  /** What the coordinator's model reads before one of its inputs; journaled with the input, so the system prompt stays the same across turns. */
  inputOrientation?: (runtime: Orchestration, runId: string, input: DeliveredInput) => string;
  model?: {
    initialize: (models: readonly (CatalogModel & { input: readonly string[] })[], initial: ModelSelection, requiredInputs: () => readonly string[]) => Promise<void>;
    selection: () => ModelSelection;
    forTurn: (runtime: Orchestration, runId: string, actorId: string, turnId: string) => ModelSelection;
  };
}

export type ManagedRunStart = {
  agent?: string;
  title: string;
  options?: Readonly<Record<string, JsonValue>>;
  /** Whom the run is shared with from its creation on; only for a signed-in user, checked like ragents.runs.share. */
  sharing?: RunSharing;
  /** Who chooses the start options and owns the run: the user of the request, null without sign-in. */
  user: ChatUser | null;
} & ({ kind: "message"; message: string } | { kind: "script"; entryId: string; parameters: Readonly<Record<string, JsonValue>> }
  | {
    kind: "package";
    directory: string;
    parameters: Readonly<Record<string, JsonValue>>;
    /** The plugin that starts the package; it stands as the owner of this start's template. */
    owner: string;
  });

export interface ManagedRunCopy {
  /** Repeating it returns the same copy; with another source or other plugin states it is refused. */
  commandId: string;
  /** What is different in the copy, for the chat and for every agent that reads on. */
  note: string;
  /** Run states of the copy in place of the inherited ones. */
  pluginStates: readonly { pluginId: string; state: JsonValue }[];
}

export interface RunManagement {
  /** With an access, the run list as its interface shows it, newest first; without one it is the server's list. */
  list: (access?: AccessContext) => Promise<ListedSession[]>;
  view: (runId: string) => RunView;
  events: (runId: string) => readonly JournalEvent[];
  create: (start: ManagedRunStart, signal?: AbortSignal) => Promise<string>;
  /** Copies an idle run with its history, attachments and file store and returns the copy's id; what cannot be copied refuses it. */
  copy: (runId: string, copy: ManagedRunCopy) => Promise<string>;
  globalSpace: (access: AccessContext, signal?: AbortSignal) => Promise<string>;
  /** A message operates the run; the host checks the same access for it as for the chat. */
  send: (runId: string, message: string, access: AccessContext, signal?: AbortSignal) => Promise<void>;
  /** With an access, the host checks the same access as for the chat's stop; without one it is the run's own stop. */
  stop: (runId: string, access?: AccessContext) => Promise<void>;
  interruptTurn: (runId: string, actorId: string, reason: string, cause?: "error") => Promise<void>;
  resetGlobal: (runId: string) => Promise<void>;
  /** The run scripts the run's owner may start, and whether each can start in the run now. */
  scripts: (runId: string, signal?: AbortSignal) => Promise<readonly RunScriptListing[]>;
  /** Starts a run script in the run as its owner would; startedBy is the actor that receives its result. */
  startScript: (runId: string, entryId: string, parameters: Readonly<Record<string, JsonValue>>, startedBy: string) => Promise<StartedScript>;
}

export const globalChatToken = serviceToken<GlobalChatPolicy>("host.global-chat");

/** The coordinators' rights for the message layer; without rights from the plugin, none counts as an own run. */
export const globalRunPolicyOf = (policy: GlobalChatPolicy | undefined): GlobalRunPolicy | undefined =>
  policy?.access ? { isCoordinator: policy.isCoordinator, runIdFor: policy.runIdFor, ...policy.access } : undefined;
export const runManagementToken = serviceToken<() => RunManagement>("host.run-management");
