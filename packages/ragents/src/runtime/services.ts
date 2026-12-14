import type { ActorProgramExecutor } from "../script/programs.ts";
import { randomUUID } from "node:crypto";
import type { NativeTypeScriptExecutor } from "../typescript/native-executor.ts";
import type { AgentActor, RunState } from "../domain/model.ts";

export type RuntimeServices = {
    now: () => string;
    newId: (kind: string) => string;
    actorPrograms?: ActorProgramExecutor;
    nativeTypeScriptExecutor?: NativeTypeScriptExecutor;
    /** The equipment an agent actor has now; the journal keeps what it was spawned with. */
    resolveAgent?: (state: RunState, actor: AgentActor) => AgentActor;
};

export const runtimeServices: RuntimeServices = {
    now: () => new Date().toISOString(),
    newId: (kind) => `${kind}_${randomUUID()}`,
};
