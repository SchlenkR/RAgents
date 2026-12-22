import { chmod, cp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { addressOf, DomainError, type RunState } from "@ragents/engine";
import { ATTACHMENT_DIRECTORY } from "@ragents/workspace-executor/src/files.ts";
import { layout, SESSION_MODE } from "./layout.js";
import { ACTOR_PROGRAMS_STATE_ID, type ActorProgramState } from "./plugin-support/actor-programs/contract.js";
import type { DocumentStore } from "./ragents/document-store.js";
import { assertRunStopped, type RunActivityOptions } from "./run-transfer.js";
import { TITLE_FILE } from "./title-compactor.js";

const refused = (message: string): DomainError => new DomainError("run-copy-unsupported", message, 409);

const programActors = (state: RunState): ReadonlySet<string> => new Set([...state.pluginStates.values()].flatMap((entry) =>
  entry.pluginId === ACTOR_PROGRAMS_STATE_ID && entry.scope.kind === "actor" && (entry.state as unknown as ActorProgramState).program ? [entry.scope.actorId] : []));

/** A copy takes over conversations, not programs, external sessions or open decisions; a run that has them is refused instead of losing them. */
export const assertRunCopyable = (options: RunActivityOptions): void => {
  assertRunStopped(options, "copy");
  const { state } = options;
  if ([...state.actions.values()].some((action) => action.status === "pending")) {
    throw refused("The run is waiting for an answer or a decision. Answer or dismiss it before the copy.");
  }
  const programs = programActors(state);
  for (const actor of state.actors.values()) {
    if (actor.kind === "human" || actor.lifecycle.kind === "stopped") continue;
    if (actor.kind === "script" || programs.has(actor.id)) throw refused(`The run has the app or script @${addressOf(actor)}, which cannot be copied. Start a new run instead.`);
    if (actor.kind === "external") throw refused(`The agent @${addressOf(actor)} works in an external session, which cannot be copied. Start a new run instead.`);
  }
};

/** Copies what the history refers to: the attachments, the file store and the title; everything else in the storage belongs to the original. */
export const copyRunStorage = async (source: string, target: string, documents: DocumentStore | undefined): Promise<void> => {
  await mkdir(layout.sessionDir(target), { mode: SESSION_MODE });
  await chmod(layout.sessionDir(target), SESSION_MODE);
  const entries = [
    ...[ATTACHMENT_DIRECTORY, TITLE_FILE].map((name) => ({ from: path.join(layout.sessionDir(source), name), to: path.join(layout.sessionDir(target), name) })),
    ...(documents ? [{ from: await documents.directoryFor(source), to: await documents.directoryFor(target) }] : []),
  ];
  for (const { from, to } of entries) if (existsSync(from)) await cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
};

export const removeRunStorage = async (runId: string, documents: DocumentStore | undefined): Promise<void> => {
  const directories = [...(documents ? [await documents.directoryFor(runId)] : []), layout.sessionDir(runId), path.join(layout.runsDir, runId)];
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
};
