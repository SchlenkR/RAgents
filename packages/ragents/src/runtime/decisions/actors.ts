
import type {
    Actor,
    AgentExecution,
    CapabilityGrant,
    ExecutableActor,
    PluginStateScope,
    RunSharing,
    RunState,
} from "../../domain/model.ts";
import { assertJsonValue, type JsonValue } from "../../domain/json.ts";
import { jsonChanges } from "../../domain/json-patch.ts";
import type { UncommittedEvent } from "../../domain/events.ts";
import { isPendingActorInput, actorDescriptionMaxLength, actorStatePluginId, pluginStateKey } from "../../domain/model.ts";
import { addressFrom, sharesNames } from "../../domain/actor-reference.ts";
import { scriptExecution } from "../../domain/driver.ts";
import { isActiveActor } from "../../domain/projection.ts";
import { event, type CommandContext, type Decision } from "../command.ts";
import { DomainError } from "../domain-error.ts";
import { descendantsOf } from "../stop.ts";
import {
    actorById,
    checkedSharing,
    commandActorOf,
    addressedActorOf,
    assertCapability,
    assertDelegation,
    uniqueHandleOf,
    clean,
    executableActorOf,
    actorHandleOf,
    hasCapability,
    newRoomNameOf,
    openedRoomOf,
} from "../guards.ts";

const selectedToolNames = (value: readonly string[] | null): string[] | null => {
    if (value === null)
        return null;

    const toolNames = value.map((name) => clean(name, "tool name"));

    if (new Set(toolNames).size !== toolNames.length)
        throw new DomainError("invalid-value", "toolNames must not contain duplicates.", 400);

    return toolNames;
};

const descriptionOf = (value: string | undefined): { description?: string } => {
    if (value === undefined)
        return {};

    const description = clean(value.replace(/\s+/g, " "), "description");

    if (description.length > actorDescriptionMaxLength)
        throw new DomainError("invalid-value", `description must not exceed ${actorDescriptionMaxLength} characters; it has ${description.length}.`, 400);

    return { description };
};

const isRunConfigurator = (state: RunState, caller: Actor) =>
    caller.id === state.ownerId || hasCapability(caller, "run.configure", { kind: "run" });

/** The owner configures the run by right; any other actor needs the capability run.configure. */
const assertRunConfigurator = (state: RunState, caller: Actor) => {
    if (!isRunConfigurator(state, caller))
        throw new DomainError(
            "run-configuration-denied",
            `${caller.displayName} may not configure the run; that takes the owner or the capability run.configure.`,
            403,
        );
};

export const selectPrimaryActor = (actorId: string): Decision => (state, context) => {
    const caller = commandActorOf(state, context);
    const target = executableActorOf(state, actorId);

    assertRunConfigurator(state, caller);

    if (!isActiveActor(target))
        throw new DomainError("actor-inactive", `Actor ${actorId} is stopped.`, 409);

    return [event(context, { type: "run.primary-actor-selected", payload: { actorId: target.id } })];
};

export const retitleRun = (title: string): Decision => (state, context) => {
    assertRunConfigurator(state, commandActorOf(state, context));

    return [event(context, { type: "run.title-changed", payload: { title: clean(title, "title") } })];
};

/** The owner replaces whom the run is shared with; changedBy names the signed-in user who asked for it. */
export const shareRun = (input: { sharing: RunSharing; changedBy: string }): Decision => (state, context) => {
    const caller = commandActorOf(state, context);

    if (caller.id !== state.ownerId)
        throw new DomainError("run-sharing-denied", `${caller.displayName} may not change whom the run is shared with; only its owner does.`, 403);

    const sharing = checkedSharing(input.sharing, state.ownerUserId);

    return [event(context, { type: "run.sharing-changed", payload: { ...sharing, changedBy: clean(input.changedBy, "changedBy") } })];
};

export const spawnAgent =
    (input: {
        handle: string;
        displayName: string;
        prompt: string;
        execution: AgentExecution;
        grants: readonly CapabilityGrant[];
        toolNames: readonly string[] | null;
        definition?: string;
        exactTools?: boolean;
        forkOf?: string;
        description?: string;
        task?: string;
    }): Decision =>
    (state, context, services) => {
        const caller = commandActorOf(state, context);
        assertCapability(caller, "agent.spawn", { kind: "run" });
        assertDelegation(caller, input.grants);

        if (input.exactTools !== undefined && input.toolNames === null)
            throw new DomainError("exact-tools-invalid", "exactTools requires an explicit tools array; omit it with tools: null.", 400);

        if (input.execution.driver.kind === "external" && (input.forkOf !== undefined || input.toolNames !== null))
            throw new DomainError("external-equipment", "An external runtime requires toolNames: null and cannot fork a model context.", 400);

        if (input.task !== undefined && caller.id !== state.ownerId)
            assertCapability(caller, "actor.input", { kind: "run" });

        const room = caller.room;
        const requested = actorHandleOf(input.handle);
        const handle = uniqueHandleOf(state, requested, room);
        const suffix = handle === requested ? "" : ` ${handle.slice(requested.length + 1)}`;
        const forkOf = input.forkOf === undefined ? undefined : forkSourceOf(state, input.forkOf, room);
        const agentId = services.newId("agent");

        return [
            event(context, {
                type: "agent.spawned",
                payload: {
                    agentId,
                    handle,
                    displayName: `${clean(input.displayName, "displayName")}${suffix}`,
                    prompt: input.prompt.trim(),
                    ...(input.definition === undefined ? {} : { definition: clean(input.definition, "definition") }),
                    execution: input.execution,
                    grants: [...input.grants],
                    toolNames: selectedToolNames(input.toolNames),
                    ...(input.exactTools === undefined ? {} : { exactTools: input.exactTools }),
                    ...(forkOf ? { forkOf } : {}),
                    ...descriptionOf(input.description),
                    ...(room === null ? {} : { room }),
                },
            }),
            ...(input.task === undefined ? [] : [event(context, {
                type: "actor.input.enqueued" as const,
                payload: {
                    inputId: services.newId("input"),
                    actorId: agentId,
                    artifactIds: [],
                    content: clean(input.task, "task"),
                    subscriptionId: null,
                    sourceEventIds: [],
                },
            })]),
        ];
    };

const forkSourceOf = (state: RunState, reference: string, room: string | null): string => {
    const source = addressedActorOf(state.actors.values(), reference, room);

    if (source.kind !== "agent")
        throw new DomainError("invalid-value", `Fork source ${reference} is not an LLM agent.`, 400);

    if (source.execution.driver.kind !== "agent")
        throw new DomainError("invalid-value", `Fork source ${reference} has no model context to fork.`, 400);

    const finishedContext = [...state.turns.values()].some((turn) =>
        turn.actorId === source.id && turn.status !== "running" && state.contextTurns.has(turn.id));

    if (source.forkOf === null && !finishedContext)
        throw new DomainError(
            "fork-without-turn",
            `Fork source ${reference} has no model context from a finished turn yet; a fork takes the context of finished turns only, never of the running one.`,
            409,
        );

    return source.id;
};

/** Where a new TypeScript actor stands: its creator's room unless `room` names one; `open` opens that room in the same command. */
export type ScriptActorRoom =
    | { kind: "creator" }
    | { kind: "existing"; name: string | null }
    | { kind: "open"; name: string; origin: string | null };

export const createScriptActor =
    (input: {
        handle: string;
        displayName: string;
        grants: readonly CapabilityGrant[];
        toolNames: readonly string[] | null;
        turnTimeoutMs?: number | null;
        description?: string;
        room?: ScriptActorRoom;
    }): Decision =>
    (state, context, services) => {
        const caller = commandActorOf(state, context);
        assertCapability(caller, "agent.spawn", { kind: "run" });
        assertDelegation(caller, input.grants);
        const placement = input.room ?? { kind: "creator" };
        const room = placement.kind === "creator" ? caller.room
            : placement.kind === "existing" ? openedRoomOf(state, placement.name)
            : newRoomNameOf(state, placement.name);
        const opened = placement.kind === "open"
            ? [event(context, { type: "room.opened", payload: { name: room!, origin: openedRoomOf(state, placement.origin) } })]
            : [];
        const handle = actorHandleOf(input.handle);
        const holder = [...state.actors.values()].find((actor) => actor.handle === handle && sharesNames(actor.room, room));
        if (holder)
            throw new DomainError("handle-exists", `Handle @${handle} already belongs to the actor @${addressFrom(holder, room)}; a name means one actor in its room and the main room.`);

        return [...opened, event(context, {
            type: "script.created",
            payload: {
                scriptId: services.newId("script"),
                handle,
                displayName: clean(input.displayName, "displayName"),
                execution: scriptExecution(input.turnTimeoutMs ?? null),
                grants: [...input.grants],
                toolNames: selectedToolNames(input.toolNames),
                ...descriptionOf(input.description),
                ...(room === null ? {} : { room }),
            },
        })];
    };

const belongsToBranch = (state: RunState, actor: ExecutableActor, ownerId: string) => {
    let creatorId = actor.createdBy;
    const visited = new Set<string>();

    while (!visited.has(creatorId)) {
        if (creatorId === ownerId)
            return true;

        visited.add(creatorId);
        const creator = state.actors.get(creatorId);
        if (!creator || creator.kind === "human")
            return false;

        creatorId = creator.createdBy;
    }

    return false;
};

export const restartActor =
    (actorId: string, reason: string): Decision =>
    (state, context) => {
        const caller = commandActorOf(state, context);
        const target = executableActorOf(state, actorId);

        if (caller.id !== state.ownerId) {
            assertCapability(caller, "execution.stopOwned", { kind: "run" });

            if (!belongsToBranch(state, target, caller.id))
                throw new DomainError(
                    "actor-restart-denied",
                    `${caller.displayName} may only restart actors in its own branch.`,
                    403,
                );
        }

        if (target.lifecycle.kind !== "stopped")
            throw new DomainError("actor-active", `Actor ${actorId} is not stopped.`);

        const restarted = event(context, { type: "actor.restarted", payload: { actorId: target.id, reason: clean(reason, "reason") } });

        return state.stoppedPrimaryActorId === target.id && isRunConfigurator(state, caller)
            ? [restarted, event(context, { type: "run.primary-actor-selected", payload: { actorId: target.id } })]
            : [restarted];
    };

const stopEventsOf = (state: RunState, context: CommandContext, targets: readonly ExecutableActor[], reason: string, cause?: "error") => {
    const failure = cause ? { cause } : {};
    const cleanReason = clean(reason, "reason");

    return targets.flatMap((target): UncommittedEvent[] => [
        ...(target.lifecycle.kind === "running"
            ? [event(context, {
                  type: "turn.interrupted" as const,
                  payload: { turnId: target.lifecycle.turnId, reason: cleanReason, ...failure },
              })]
            : []),
        event(context, { type: "actor.stopped", payload: { actorId: target.id, reason: cleanReason, ...failure } }),
        ...[...state.subscriptions.values()]
            .filter((subscription) => subscription.subscriberId === target.id && subscription.status === "active")
            .map((subscription) => event(context, {
                type: "subscription.removed" as const,
                payload: {
                    subscriptionId: subscription.id,
                    reason: cleanReason,
                    discardedInputIds: [...state.inputs.values()]
                        .filter((input) =>
                            input.subscriptionId === subscription.id && isPendingActorInput(input))
                        .map((input) => input.id),
                },
            })),
    ]);
};

const stoppableActorOf = (state: RunState, caller: Actor, actorId: string) => {
    const target = executableActorOf(state, actorId);

    if (caller.id !== state.ownerId) {
        assertCapability(caller, "execution.stopOwned", { kind: "run" });

        if (!belongsToBranch(state, target, caller.id))
            throw new DomainError("actor-stop-denied", `${caller.displayName} may only stop actors in its own branch.`, 403);
    }

    if (!isActiveActor(target))
        throw new DomainError("actor-inactive", `Actor ${actorId} is already stopped.`);

    return target;
};

/** Stops the actor and all of its active descendants together, in the name of the caller. */
export const stopActor =
    (actorId: string, reason: string, cause?: "error"): Decision =>
    (state, context) => {
        const target = stoppableActorOf(state, commandActorOf(state, context), actorId);

        return stopEventsOf(state, context, [target, ...descendantsOf({ actors: state.actors.values() }, target.id)], reason, cause);
    };

/** Stops exactly these actors together; the caller names every one of them. */
export const stopActors =
    (actorIds: readonly string[], reason: string): Decision =>
    (state, context) => {
        const caller = commandActorOf(state, context);

        if (actorIds.length === 0)
            throw new DomainError("invalid-value", "actorIds must name at least one actor.", 400);

        if (new Set(actorIds).size !== actorIds.length)
            throw new DomainError("invalid-value", "actorIds must not contain duplicates.", 400);

        return stopEventsOf(state, context, actorIds.map((actorId) => stoppableActorOf(state, caller, actorId)), reason);
    };

const stateChange = (state: RunState, context: CommandContext, pluginId: string, scope: PluginStateScope, raw: JsonValue): UncommittedEvent => {
    assertJsonValue(raw, "state");
    const value: JsonValue = JSON.parse(JSON.stringify(raw));
    const previous = state.pluginStates.get(pluginStateKey(pluginId, scope));
    const replacement = event(context, { type: "plugin.state-replaced", payload: { pluginId, scope, state: value } });
    if (previous) {
        const changes = jsonChanges(previous.state, value);
        const patch = event(context, { type: "plugin.state-patched", payload: { pluginId, scope, changes } });
        if (Buffer.byteLength(JSON.stringify(patch)) < Buffer.byteLength(JSON.stringify(replacement)))
            return patch;
    }
    return replacement;
};

export const replacePluginState =
    (input: { pluginId: string; scope: PluginStateScope; state: JsonValue }): Decision =>
    (state, context) => {
        const caller = commandActorOf(state, context);
        const pluginId = clean(input.pluginId, "pluginId");

        if (input.scope.kind === "actor") {
            actorById(state, input.scope.actorId);

            if (caller.id !== input.scope.actorId && caller.id !== state.ownerId)
                throw new DomainError("plugin-state-access-denied", "An actor may only replace its own plugin state.", 403);
        }

        if (caller.kind !== "human")
            assertCapability(caller, "plugin.state.write", { kind: "run" });

        return [stateChange(state, context, pluginId, input.scope, input.state)];
    };

export const replaceActorState = (actorId: string, value: JsonValue): Decision => (state, context) => {
    const caller = commandActorOf(state, context);
    executableActorOf(state, actorId);
    if (caller.id !== actorId && caller.id !== state.ownerId)
        throw new DomainError("actor-state-access-denied", "An actor may only replace its own intrinsic state.", 403);

    return [stateChange(state, context, actorStatePluginId, { kind: "actor", actorId }, value)];
};
