import { addressOf, artifactContentPath } from "@ragents/engine/src/http/contracts";

export interface RunCapabilityGrant {
  capability: string;
  scope: { kind: "run" } | { kind: "workspace"; path: string };
  delegable: boolean;
  usable?: boolean;
}

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export interface RunExecution {
  driver: {
    kind: string;
    config: {
      provider?: string | null;
      model?: string | null;
      thinking?: string | null;
      runtime?: string;
    };
  };
  workspacePath: string | null;
  turnTimeoutMs: number | null;
}

export interface RunActor {
  id: string;
  kind: "human" | "agent" | "script" | "external";
  handle: string;
  /** The actor's room; null or absent is the main room. */
  room?: string | null;
  displayName: string;
  grants: RunCapabilityGrant[];
  createdAt: string;
  createdBy?: string;
  description?: string | null;
  definition?: string;
  prompt?: string;
  source?: string;
  sourceHash?: string;
  platformVersion?: 2;
  compilationHash?: string;
  capabilityIds?: string[];
  capabilityContractHash?: string;
  inputs?: Record<string, string>;
  execution?: RunExecution;
  lifecycle?:
    | { kind: "idle"; since: string }
    | { kind: "running"; turnId: string; inputId: string; startedAt: string }
    | { kind: "stopped"; stoppedAt: string; reason: string };
  usage?: RunUsage;
  toolNames?: string[] | null;
  /** Since a run stop it starts no turn until the run continues it as its primary actor or someone addresses it directly. */
  held?: true;
}

export type RunActorInputLifecycle =
  | { kind: "pending" }
  | { kind: "claimed"; turnId: string; steered: boolean }
  | { kind: "discarded"; at: string; reason: string };

export interface RunActorInput {
  presentation?: "background";
  id: string;
  actorId: string;
  content: string;
  artifactIds: string[];
  sourceEventIds: string[];
  subscriptionId: string | null;
  enqueuedBy: string;
  enqueuedAt: string;
  sequence: number;
  lifecycle: RunActorInputLifecycle;
}

export const isPendingRunActorInput = (input: RunActorInput) =>
  input.lifecycle.kind === "pending";

export interface RunTurnOutput {
  text: string;
  sequence: number;
  occurredAt: string;
}

export interface RunTurn {
  id: string;
  actorId: string;
  inputId: string;
  status: "running" | "completed" | "failed" | "interrupted";
  startedAt: string;
  finishedAt: string | null;
  reason: string | null;
  usage: RunUsage;
  outputs?: RunTurnOutput[];
  toolCalls?: readonly { id: string; name: string; status: "running" | "completed" | "failed" | "interrupted"; startedAt: string; finishedAt: string | null }[];
}

const isRunTurnOutput = (value: unknown): value is RunTurnOutput => {
  if (typeof value !== "object" || value === null) return false;
  const output = value as RunTurnOutput;
  return typeof output.text === "string"
    && typeof output.sequence === "number"
    && typeof output.occurredAt === "string";
};

/** The model responses of a turn in journal order; a view without the field yields nothing. */
export const runTurnOutputs = (turn: RunTurn): RunTurnOutput[] =>
  (Array.isArray(turn.outputs) ? turn.outputs.filter(isRunTurnOutput) : [])
    .sort((left, right) => left.sequence - right.sequence);

export type RunSubscription = {
  id: string;
  subscriberId: string;
  sourceActorIds: string[] | null;
  sourceActorKinds: Array<RunActor["kind"]> | null;
  eventTypes: string[];
  includeSelf: boolean;
  createdBy: string;
  createdAt: string;
  createdSequence: number;
} & (
  | { status: "active" }
  | { status: "removed"; endedAt: string; reason: string }
  | { status: "failed"; endedAt: string; reason: string; sourceEventId: string }
);

export interface RunPluginState {
  pluginId: string;
  scope: { kind: "run" } | { kind: "actor"; actorId: string };
  state: unknown;
  updatedAt: string;
}

export interface RunAction {
  id: string;
  askedBy: string;
  owner: string;
  title: string;
  description: string | null;
  parameters: Record<string, string>;
  input: { label: string; placeholder: string | null; required: boolean } | null;
  payload: unknown;
  status: "pending" | "approved" | "dismissed";
  proposedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  result: unknown;
}

export interface RunArtifact {
  id: string;
  title: string;
  mediaType: string;
  hash: string;
  size: number;
  previousVersionId: string | null;
  createdBy: string;
  createdAt: string;
}

export interface RunStopped {
  stoppedAt: string;
  reason: string;
  userId: string | null;
}

export interface RunView {
  id: string;
  revision: number;
  title: string;
  ownerId: string;
  agent?: string | null;
  primaryActorId: string | null;
  stoppedPrimaryActorId?: string | null;
  stopped?: RunStopped | null;
  createdAt: string;
  forkedFrom: { runId: string; sequence: number } | null;
  rooms?: { name: string; origin: string | null; openedBy: string; openedAt: string }[];
  actors: RunActor[];
  inputs: RunActorInput[];
  turns: RunTurn[];
  subscriptions: RunSubscription[];
  pluginStates: RunPluginState[];
  actions: RunAction[];
  artifacts: RunArtifact[];
}

/** The conversation partner of the run chat: the primary actor or, while none is chosen, the actor stopped as primary. */
export const chatPrimaryId = (view: RunView): string | null => view.primaryActorId ?? view.stoppedPrimaryActorId ?? null;

export type ActorTone = "agent" | "primary" | "script";

export const actorTone = (view: RunView, actor: RunActor): ActorTone =>
  actor.kind === "script" ? "script" : actor.id === view.primaryActorId ? "primary" : "agent";

export const runViewFrom = (value: unknown): RunView | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const view = value as RunView;
  return typeof view.id === "string"
    && typeof view.ownerId === "string"
    && (typeof view.primaryActorId === "string" || view.primaryActorId === null)
    && Array.isArray(view.actors)
    && Array.isArray(view.inputs)
    && Array.isArray(view.turns)
    && Array.isArray(view.subscriptions)
    && Array.isArray(view.pluginStates)
    && Array.isArray(view.actions)
    && Array.isArray(view.artifacts)
    ? view
    : undefined;
};

export const runArtifactContentUrl = (runId: string, artifactId: string) => artifactContentPath(runId, artifactId);

/** The address that names the actor from the main room: room.handle in a room, the bare handle in the main room. */
export const actorAddress = (actor: Pick<RunActor, "id" | "handle" | "room">): string => addressOf(actor);

export const runActorFrom = (value: unknown): RunActor => {
  const actor = value as RunActor | undefined;
  if (typeof actor?.id !== "string" || typeof actor.handle !== "string") {
    throw new Error("The card context contains no actor of the run view");
  }
  return actor;
};

export const actorPluginState = (view: RunView, pluginId: string, actorId: string): unknown =>
  view.pluginStates
    .find((entry) => entry.pluginId === pluginId && entry.scope.kind === "actor" && entry.scope.actorId === actorId)
    ?.state;
