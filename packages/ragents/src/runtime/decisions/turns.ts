import type { EventPayloads, ModelStepBlock, ModelToolResultPart, NewestOnlyMark, UncommittedEvent } from "../../domain/events.ts";
import { canCompactAfterTurn } from "../../domain/model-context-boundary.ts";
import type { JsonValue } from "../../domain/json.ts";
import { isPendingActorInput, type TurnUsage } from "../../domain/model.ts";
import { event, type Decision } from "../command.ts";
import { DomainError } from "../domain-error.ts";
import { actorById, commandActorOf, assertSelf, clean, executableActorOf } from "../guards.ts";

const runningTurn = (state: Parameters<Decision>[0], context: Parameters<Decision>[1], actorId: string, turnId: string) => {
    assertSelf(context, actorId, "record activity");
    const target = executableActorOf(state, actorId);

    if (target.lifecycle.kind !== "running" || target.lifecycle.turnId !== turnId)
        throw new DomainError("turn-mismatch", `Turn ${turnId} is not running for actor ${actorId}.`, 409);

    commandActorOf(state, context);

    return target;
};

export const startTurn =
    (actorId: string, inputId: string): Decision =>
    (state, context, services) => {
        actorById(state, context.actorId);
        assertSelf(context, actorId, "start a turn");
        const target = executableActorOf(state, actorId);

        if (target.lifecycle.kind !== "idle")
            throw new DomainError("actor-not-idle", `Actor ${actorId} cannot start a turn while ${target.lifecycle.kind}.`, 409);

        if (state.stopped)
            throw new DomainError("run-stopped", `The run is stopped; ${target.displayName} starts no turn until a human message continues it.`, 409);

        if (target.held)
            throw new DomainError("actor-held", `${target.displayName} is held since the run stop and starts no turn until it is addressed directly.`, 409);

        const input = state.inputs.get(inputId);

        if (!input)
            throw new DomainError("input-not-found", `Input ${inputId} does not exist.`, 404);

        if (input.actorId !== actorId)
            throw new DomainError("input-not-addressed", `Input ${inputId} is not addressed to actor ${actorId}.`, 400);

        if (input.lifecycle.kind === "claimed")
            throw new DomainError("input-consumed", `Input ${inputId} was already consumed by turn ${input.lifecycle.turnId}.`, 409);

        if (input.lifecycle.kind === "discarded")
            throw new DomainError("input-discarded", `Input ${inputId} was discarded.`, 409);

        return [event(context, {
            type: "turn.started",
            payload: { turnId: services.newId("turn"), inputId },
        })];
    };

/** Pending inputs join a running agent turn in their journal order; nothing may be skipped. */
export const steerInputs =
    (actorId: string, input: { turnId: string; inputIds: readonly string[] }): Decision =>
    (state, context) => {
        const target = runningTurn(state, context, actorId, input.turnId);

        if (state.stopped)
            throw new DomainError("run-stopped", "Inputs wait until a human message continues the run.", 409);

        if (target.execution.driver.kind !== "agent")
            throw new DomainError("steering-unsupported", `Actor ${actorId} runs without a model and takes no steering.`, 409);

        if (input.inputIds.length === 0)
            throw new DomainError("steering-empty", `Steering into turn ${input.turnId} names no input.`, 400);

        const pending = [...state.inputs.values()]
            .filter((entry) => entry.actorId === actorId && isPendingActorInput(entry))
            .sort((left, right) => left.sequence - right.sequence)
            .map((entry) => entry.id);

        if (input.inputIds.some((inputId, index) => pending[index] !== inputId))
            throw new DomainError(
                "steering-order",
                `Steering into turn ${input.turnId} must take the oldest pending inputs in order; pending are ${pending.join(", ") || "none"}.`,
                409,
            );

        return input.inputIds.map((inputId) => event(context, {
            type: "turn.input-steered",
            payload: { turnId: input.turnId, inputId },
        }));
    };

const appendText = (
    type: "model.output.completed" | "model.reasoning.completed" | "model.output.interrupted" | "runtime.output.recorded",
    actorId: string,
    input: { turnId: string; text: string; isError?: boolean },
): Decision => (state, context) => {
    runningTurn(state, context, actorId, input.turnId);

    const failure = type === "runtime.output.recorded" && input.isError ? { isError: true } : {};
    return [event(context, { type, payload: { turnId: input.turnId, text: clean(input.text, "text"), ...failure } })];
};

export const appendInterruptedModelOutput = (actorId: string, input: { turnId: string; text: string }): Decision =>
    appendText("model.output.interrupted", actorId, input);

export const appendRuntimeOutput = (actorId: string, input: { turnId: string; text: string; isError?: boolean }): Decision =>
    appendText("runtime.output.recorded", actorId, input);

export const appendExternalOutput = (actorId: string, input: { turnId: string; text: string; reasoning: boolean }): Decision =>
    (state, context, services) => {
        const actor = runningTurn(state, context, actorId, input.turnId);
        if (actor.execution.driver.kind !== "external")
            throw new DomainError("external-output-unsupported", "Only an external runtime can record output without a model step.", 409);
        return appendText(input.reasoning ? "model.reasoning.completed" : "model.output.completed", actorId, input)(state, context, services);
    };

/** The input exactly as the model received it, at its place between the model steps. */
export const presentModelInput =
    (actorId: string, input: EventPayloads["model.input.presented"]): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, { type: "model.input.presented", payload: input })];
    };

export type CompletedModelStep = Omit<EventPayloads["model.step.completed"], "turnId" | "content"> & {
    content: readonly (
        | { type: "text"; text: string; textSignature?: string }
        | { type: "thinking"; thinking: string; thinkingSignature?: string; redacted?: boolean }
        | Extract<ModelStepBlock, { type: "toolCall" }>
    )[];
};

/** One command: the text and reasoning a step made visible as observation events, then the step itself, which does not repeat them. */
export const completeModelStep =
    (actorId: string, input: { turnId: string; step: CompletedModelStep }): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);
        const observed: UncommittedEvent[] = [];
        const content = input.step.content.map((block): ModelStepBlock => {
            if (block.type === "text" && block.text.trim()) {
                observed.push(event(context, { type: "model.output.completed", payload: { turnId: input.turnId, text: block.text } }));
                const { text: _text, ...rest } = block;
                return rest;
            }

            if (block.type === "thinking" && block.thinking.trim()) {
                observed.push(event(context, { type: "model.reasoning.completed", payload: { turnId: input.turnId, text: block.thinking } }));
                const { thinking: _thinking, ...rest } = block;
                return rest;
            }

            return { ...block };
        });

        return [
            ...observed,
            event(context, { type: "model.step.completed", payload: { turnId: input.turnId, ...input.step, content } }),
        ];
    };

export const presentToolResult =
    (
        actorId: string,
        input: { turnId: string; toolCallId: string; toolName: string; isError: boolean; content?: ModelToolResultPart[]; newestOnly?: NewestOnlyMark },
    ): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, { type: "model.tool-result.presented", payload: input })];
    };

export const compactContext =
    (actorId: string, input: EventPayloads["context.compacted"]): Decision =>
    (state, context) => {
        if (context.turnId === input.turnId && canCompactAfterTurn(state, actorId, input.turnId))
            assertSelf(context, actorId, "compact context");
        else
            runningTurn(state, context, actorId, input.turnId);

        return [event(context, { type: "context.compacted", payload: input })];
    };

export const maskContext =
    (actorId: string, input: EventPayloads["context.masked"]): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, { type: "context.masked", payload: input })];
    };

export const startToolCall =
    (actorId: string, input: { turnId: string; toolCallId: string; name: string; input: JsonValue; ignoredFields?: string[] }): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, {
            type: "tool.call.started",
            payload: {
                turnId: input.turnId,
                toolCallId: clean(input.toolCallId, "toolCallId"),
                name: clean(input.name, "name"),
                input: input.input,
                ...(input.ignoredFields ? { ignoredFields: input.ignoredFields } : {}),
            },
        })];
    };

export const completeToolCall =
    (actorId: string, input: { turnId: string; toolCallId: string; name: string; output: JsonValue }): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, {
            type: "tool.call.completed",
            payload: {
                turnId: input.turnId,
                toolCallId: clean(input.toolCallId, "toolCallId"),
                name: clean(input.name, "name"),
                output: input.output,
            },
        })];
    };

export const recordToolCallSource =
    (actorId: string, input: { turnId: string; toolCallId: string; code: string; path: string | null }): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);
        const call = state.turns.get(input.turnId)?.toolCalls.find((entry) => entry.id === input.toolCallId);
        if (!call)
            throw new DomainError("tool-call-missing", `Tool call ${input.toolCallId} does not exist in turn ${input.turnId}.`, 404);
        if (call.status !== "running")
            throw new DomainError("tool-call-finished", `Tool call ${input.toolCallId} in turn ${input.turnId} is already ${call.status}.`, 409);
        return [event(context, { type: "tool.call.source", payload: input })];
    };

const failureText = (error: string | null | undefined) => error?.trim() || "Error without a cause";

export const failToolCall =
    (actorId: string, input: { turnId: string; toolCallId: string; name: string; error: string }): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        return [event(context, {
            type: "tool.call.failed",
            payload: {
                turnId: input.turnId,
                toolCallId: clean(input.toolCallId, "toolCallId"),
                name: clean(input.name, "name"),
                error: failureText(input.error),
            },
        })];
    };

export const finishTurn =
    (
        actorId: string,
        input: { turnId: string; usage?: TurnUsage }
            & ({ outcome: "completed" } | { outcome: "failed"; reason: string }),
    ): Decision =>
    (state, context) => {
        runningTurn(state, context, actorId, input.turnId);

        const usage = input.usage ? { usage: input.usage } : {};

        return [event(context, {
            type: "turn.finished",
            payload: input.outcome === "failed"
                ? { turnId: input.turnId, outcome: input.outcome, reason: clean(input.reason, "reason"), ...usage }
                : { turnId: input.turnId, outcome: input.outcome, ...usage },
        })];
    };

export const interruptTurn =
    (actorId: string, input: { turnId: string; reason: string; cause?: "server-stop" | "error" }): Decision =>
    (state, context) => {
        const caller = actorById(state, context.actorId);
        const target = executableActorOf(state, actorId);

        if (caller.id !== actorId && caller.id !== state.ownerId)
            throw new DomainError("turn-interrupt-denied", `Actor ${caller.id} may not interrupt ${actorId}.`, 403);

        if (target.lifecycle.kind !== "running" || target.lifecycle.turnId !== input.turnId)
            throw new DomainError("turn-mismatch", `Turn ${input.turnId} is not running for actor ${actorId}.`, 409);

        return [event(context, {
            type: "turn.interrupted",
            payload: { turnId: input.turnId, reason: clean(input.reason, "reason"), ...(input.cause ? { cause: input.cause } : {}) },
        })];
    };
