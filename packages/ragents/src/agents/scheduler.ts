import { isPendingActorInput, type ExecutableActor, type RunView, type TurnUsage } from "../domain/model.ts";
import { canCompactAfterTurn } from "../domain/model-context-boundary.ts";
import { addressOf } from "../domain/actor-reference.ts";
import {
    isAutomated,
    type AgentDriver,
    type AutomatedDriverKind,
    type DriverEvent,
    type DriverRegistry,
    type DriverToolEvent,
    type LiveEvent,
    type SteeredInput,
    type TurnAttachment,
    type TurnRequest,
} from "../drivers/types.ts";
import type { JsonValue } from "../domain/json.ts";
import type { JournalEvent } from "../domain/events.ts";
import type { ModelSelection } from "../domain/driver.ts";
import type { CommandContext } from "../runtime/command.ts";
import type { ActorRuntimeContribution } from "../plugin-types.ts";
import type { Journal } from "../runtime/journal.ts";
import type { Orchestration } from "../runtime/orchestration.ts";
import type { ModelCatalog } from "./catalog.ts";
import { actorRosterText, deliveredInputOf, renderedPromptFor, type DeliveredInput } from "./delivery.ts";
import type { LiveBus } from "./live.ts";
import { ToolRegistry, type ToolProvider } from "./plugins.ts";
import { holdsUsable, type RunFunction } from "./tools.ts";
import type { WorkspaceToolNaming } from "./workspace-tools.ts";
import { TurnToolset } from "./toolset.ts";
import { toolOrientationText } from "./tool-orientation.ts";
import { claimTurn, type ClaimedTurn } from "./turn.ts";
import { turnModelContext } from "./model-context.ts";
import { FixedWorkspaces, type Workspaces } from "./workspaces.ts";

type BasePrompt = string | { systemPrompt: string; instructionPrompt: string; suffix?: string };

type PreparedTurn = {
    request: Omit<TurnRequest<"script">, "driverKind" | "invoke">;
    toolset: TurnToolset;
    startView: RunView;
    next: () => number;
};

export type TurnSchedulerOptions = {
    drivers: DriverRegistry;
    actorRuntimes?: readonly ActorRuntimeContribution[];
    catalog: ModelCatalog;
    workspaces?: Workspaces;
    registry?: ToolProvider | undefined;
    live?: LiveBus | undefined;
    workspaceToolNaming?: WorkspaceToolNaming | undefined;
    /** The prompt of the actor before its contract; toolNames are its functions, native and snippet-only. */
    basePrompt?: (runId: string, actor: ExecutableActor, toolNames: readonly string[]) => BasePrompt | Promise<BasePrompt>;
    contract?: (actor: ExecutableActor, toolNames: readonly string[]) => string;
    systemPromptSuffix?: (actor: ExecutableActor, toolNames: readonly string[]) => string | Promise<string> | undefined;
    toolChapters?: (runId: string, actor: ExecutableActor, toolNames: readonly string[], availableTools: readonly RunFunction[]) => string | Promise<string>;
    /** What a model reads before one of its inputs, such as the interface context of a message; journaled with the input, never in the system prompt. */
    inputOrientation?: (runId: string, input: DeliveredInput) => string;
    modelSelection?: (turn: ClaimedTurn, actor: ExecutableActor) => ModelSelection;
    onError?: (error: unknown) => void;
    /** Whether the host currently allows this run to execute. */
    runAvailable?: (runId: string) => boolean;
    /** How long an interruption waits for the aborted driver before it ends the turn in the journal alone. */
    interruptWaitMs?: number;
};

/** Who interrupts a turn and why; the interruption is written in this command context. */
export type TurnInterruption = {
    context: CommandContext;
    reason: string;
    cause?: "server-stop" | "error";
};


const DEFAULT_INTERRUPT_WAIT_MS = 15_000;

/** Longer inputs do not join a running turn; they wait for their own turn. */
export const STEERING_MAX_CHARS = 30_000;

type ActiveTurn = {
    runId: string;
    actorId: string;
    controller: AbortController;
    compactingWhileIdle: boolean;
    promise: Promise<void>;
};

type RuntimeLifecycle = Pick<AgentDriver, "disposeAgent" | "haltRun" | "disposeRun" | "shutdown" | "waitForRunSettlement">;

type PendingAgentDisposal = {
    runId: string;
    actorId: string;
    remaining: Set<RuntimeLifecycle>;
    dispose: () => Promise<void>;
    promise: Promise<boolean> | null;
    lastError: unknown | null;
};

type RunStop = {
    retire: boolean;
    promise: Promise<void>;
};

type RunQuarantine = {
    promise: Promise<void>;
};

type RunRuntimeState = {
    stopping: boolean;
    retired: boolean;
    stop: RunStop | null;
    quarantine: RunQuarantine | null;
    haltBoundaries: number;
};

const clearRunRuntimeState: RunRuntimeState = {
    stopping: false,
    retired: false,
    stop: null,
    quarantine: null,
    haltBoundaries: 0,
};

const keyOf = (runId: string, actorId: string) => JSON.stringify([runId, actorId]);

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

class TurnTimeoutError extends Error {
    constructor(ms: number) {
        const unit = ms % 60_000 === 0 ? "minute" : ms % 1_000 === 0 ? "second" : "millisecond";
        const amount = ms / (unit === "minute" ? 60_000 : unit === "second" ? 1_000 : 1);
        super(`The turn made no progress for ${amount} ${unit}${amount === 1 ? "" : "s"} and was stopped.`);
        this.name = "TurnTimeoutError";
    }
}

const cancellationReason = (signal: AbortSignal) => signal.reason instanceof TurnTimeoutError
    ? signal.reason.message
    : "The turn was cancelled.";

const turnProgressEvents = new Set<JournalEvent["type"]>([
    "model.step.completed",
    "model.input.presented",
    "model.output.completed",
    "model.reasoning.completed",
    "model.tool-result.presented",
    "tool.call.started",
    "tool.call.source",
    "tool.call.completed",
    "tool.call.failed",
    "turn.input-steered",
    "runtime.output.recorded",
    "context.compacted",
    "context.masked",
]);

export class TurnScheduler {
    readonly #runtime: Orchestration;
    readonly #journal: Journal;
    readonly #drivers: DriverRegistry;
    readonly #runtimes: ReadonlyMap<string, AgentDriver<"external">>;
    readonly #programLifecycle: RuntimeLifecycle;
    readonly #catalog: ModelCatalog;
    readonly #workspaces: Workspaces;
    readonly #registry: ToolProvider | undefined;
    readonly #live: LiveBus | undefined;
    readonly #workspaceToolNaming: WorkspaceToolNaming | undefined;
    readonly #basePrompt: (runId: string, actor: ExecutableActor, toolNames: readonly string[]) => BasePrompt | Promise<BasePrompt>;
    readonly #contract: NonNullable<TurnSchedulerOptions["contract"]>;
    readonly #systemPromptSuffix: TurnSchedulerOptions["systemPromptSuffix"];
    readonly #toolChapters: (
        runId: string,
        actor: ExecutableActor,
        toolNames: readonly string[],
        availableTools: readonly RunFunction[],
    ) => string | Promise<string>;
    readonly #inputOrientation: (runId: string, input: DeliveredInput) => string;
    readonly #onError: (error: unknown) => void;
    readonly #runAvailable: (runId: string) => boolean;
    readonly #modelSelection: TurnSchedulerOptions["modelSelection"];
    readonly #active = new Map<string, ActiveTurn>();
    readonly #interruptions = new Map<string, TurnInterruption & { turnId: string }>();
    readonly #interruptWaitMs: number;
    readonly #blocked = new Map<string, number>();
    readonly #toolChecks = new Map<string, Promise<void>>();
    readonly #lifecycle = new Set<{ runId: string; promise: Promise<void> }>();
    readonly #pendingAgentDisposals = new Map<string, PendingAgentDisposal>();
    readonly #runs = new Map<string, RunRuntimeState>();
    #unsubscribe: (() => void) | null = null;
    #stopped = false;
    #stopPromise: Promise<void> | null = null;

    constructor(runtime: Orchestration, journal: Journal, options: TurnSchedulerOptions) {
        this.#runtime = runtime;
        this.#journal = journal;
        this.#drivers = options.drivers;
        this.#runtimes = new Map((options.actorRuntimes ?? []).map(({ id, driver }) => [id, driver]));
        if (this.#runtimes.size !== (options.actorRuntimes ?? []).length)
            throw new Error("An external actor runtime is registered more than once.");
        this.#programLifecycle = {
            disposeAgent: async (runId, actorId) => runtime.actorProgramLifecycle?.stopActor?.(runId, actorId),
            haltRun: async (runId) => runtime.actorProgramLifecycle?.stopRun?.(runId),
            disposeRun: async (runId) => runtime.actorProgramLifecycle?.disposeRun?.(runId),
            shutdown: async () => runtime.actorProgramLifecycle?.shutdown?.(),
            waitForRunSettlement: (runId) => runtime.actorProgramLifecycle?.waitForRunSettlement?.(runId),
        };
        this.#catalog = options.catalog;
        this.#workspaces = options.workspaces ?? new FixedWorkspaces();
        this.#registry = options.registry;
        this.#live = options.live;
        this.#workspaceToolNaming = options.workspaceToolNaming;
        this.#basePrompt = options.basePrompt ?? ((_runId, actor) => (actor.kind === "agent" ? actor.prompt : ""));
        this.#contract = options.contract ?? (() => "");
        this.#systemPromptSuffix = options.systemPromptSuffix;
        this.#toolChapters = options.toolChapters ?? (() => "");
        this.#inputOrientation = options.inputOrientation ?? (() => "");
        this.#modelSelection = options.modelSelection;
        this.#onError = options.onError ?? ((error) => console.error("Turn scheduler failed:", error));
        this.#runAvailable = options.runAvailable ?? (() => true);
        this.#interruptWaitMs = options.interruptWaitMs ?? DEFAULT_INTERRUPT_WAIT_MS;
    }

    #workspaceToolsFor(actor: ExecutableActor): readonly string[] {
        const names = this.#workspaceToolNaming?.agentToolNames(actor.execution.driver.kind);

        if (!names)
            return [];

        if (!holdsUsable(actor, "workspace.use"))
            return [];

        return [...names.read, ...names.write, ...names.execute];
    }

    async #systemPromptFor(runId: string, actor: ExecutableActor, functions: readonly RunFunction[], plain: boolean) {
        if (actor.kind === "agent" && plain && !actor.definition) return { systemPrompt: actor.prompt.trim() };
        const toolNames = functions.map((tool) => tool.name);
        const base = await this.#basePrompt(runId, actor, toolNames);
        const customSuffix = (typeof base === "string" ? undefined : base.suffix) ?? await this.#systemPromptSuffix?.(actor, toolNames);
        const suffix = customSuffix !== undefined ? customSuffix.trim()
            : [this.#contract(actor, toolNames).trim(), actor.kind === "agent" ? toolOrientationText(functions) : ""].filter(Boolean).join("\n\n");
        const workspace = customSuffix === undefined && this.#workspaceToolsFor(actor).some((name) => toolNames.includes(name))
            ? this.#workspaces.description(runId, toolNames) : undefined;
        return {
            systemPrompt: [(typeof base === "string" ? base : base.systemPrompt).trim(), suffix, workspace].filter(Boolean).join("\n\n"),
            instructionPrompt: [(typeof base === "string" ? base : base.instructionPrompt).trim(), suffix].filter(Boolean).join("\n\n"),
        };
    }

    start() {
        if (this.#unsubscribe)
            return;

        if (this.#stopped)
            throw new Error("A stopped turn scheduler cannot be restarted.");

        this.#unsubscribe = this.#journal.subscribe((events) => {
            try {
                for (const event of events) {
                    if (event.type === "actor.input.enqueued" || event.type === "turn.started") {
                        const actorId = event.type === "actor.input.enqueued" ? event.payload.actorId : event.actorId;
                        const active = this.#active.get(keyOf(event.runId, actorId));
                        if (active?.compactingWhileIdle) active.controller.abort();
                    }
                    if (event.type === "run.stopped") {
                        for (const active of this.#active.values())
                            if (active.runId === event.runId && active.compactingWhileIdle) active.controller.abort();
                    }
                    if (event.type === "actor.stopped")
                        this.#disposeAgentRuntime(event.runId, event.payload.actorId);
                    if (event.type === "actor.restarted")
                        this.#reviveAgentRuntime(event.runId, event.payload.actorId);
                    if (event.type === "agent.spawned")
                        this.#checkToolNames(event.runId, event.payload.agentId);
                    if (event.type === "script.created")
                        this.#checkToolNames(event.runId, event.payload.scriptId);
                    if (event.type === "actor.restarted")
                        this.#checkToolNames(event.runId, event.payload.actorId);
                }

                for (const runId of new Set(events.map((event) => event.runId)))
                    this.#scanRun(runId);
            } catch (error) {
                this.#onError(error);
            }
        });

        for (const runId of this.#journal.runIds())
            this.#scanRun(runId);
    }

    abort(runId: string, actorId: string) {
        this.#active.get(keyOf(runId, actorId))?.controller.abort();
    }

    isRunning(runId: string, actorId: string) {
        const active = this.#active.get(keyOf(runId, actorId));
        return active !== undefined && !active.compactingWhileIdle;
    }

    hasRunningTurn() {
        return [...this.#active.values()].some((active) => !active.compactingWhileIdle);
    }

    /** Ends only the running turn of this actor; the actor stays active, and without a running turn nothing happens. */
    async interruptTurn(runId: string, actorId: string, interruption: TurnInterruption) {
        const turnId = this.#runningTurnId(runId, actorId);

        if (!turnId)
            return;

        const key = keyOf(runId, actorId);
        const active = this.#active.get(key);

        if (active) {
            if (!this.#interruptions.has(key))
                this.#interruptions.set(key, { ...interruption, turnId });

            active.controller.abort();
            await this.#settledWithin(active.promise, this.#interruptWaitMs);
        }

        if (this.#runningTurnId(runId, actorId) !== turnId)
            return;

        this.#runtime.interruptTurn(interruption.context, runId, actorId, { turnId, reason: interruption.reason,
            ...(interruption.cause ? { cause: interruption.cause } : {}) });

        if (active)
            this.#live?.publish(runId, actorId, { kind: "turn-finished", turnId, outcome: "abandoned" });
    }

    async interruptRun(runId: string, interruption: TurnInterruption) {
        const running = this.#runtime.view(runId).actors.filter((actor) => actor.kind !== "human" && actor.lifecycle.kind === "running");

        await Promise.all(running.map((actor) => this.interruptTurn(runId, actor.id, {
            context: { ...interruption.context, commandId: `${interruption.context.commandId}:interrupt:${actor.id}` },
            reason: interruption.reason,
        })));
    }

    #runningTurnId(runId: string, actorId: string) {
        const actor = this.#actor(runId, actorId);

        return actor?.lifecycle.kind === "running" ? actor.lifecycle.turnId : null;
    }

    async #settledWithin(promise: Promise<void>, timeoutMs: number) {
        let timer: ReturnType<typeof setTimeout> | undefined;

        try {
            await Promise.race([promise, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
        } finally {
            clearTimeout(timer);
        }
    }

    async waitForIdle() {
        while (this.#active.size > 0 || this.#lifecycle.size > 0 || this.#toolChecks.size > 0) {
            await Promise.allSettled([
                ...[...this.#active.values()].map((entry) => entry.promise),
                ...[...this.#lifecycle].map((entry) => entry.promise),
                ...this.#toolChecks.values(),
            ]);
        }

        await this.#retryAgentDisposals();
    }

    stopRun(runId: string) {
        const activeStop = this.#runState(runId).stop;
        this.#updateRunState(runId, { retired: true, quarantine: null });

        if (activeStop?.retire)
            return activeStop.promise;

        if (activeStop)
            return this.#rememberRunStop(runId, true, activeStop.promise
                .catch(() => undefined)
                .then(() => this.#stopOneRun(runId, true)));

        return this.#beginRunStop(runId, true);
    }

    #runState(runId: string): RunRuntimeState {
        return this.#runs.get(runId) ?? clearRunRuntimeState;
    }

    #updateRunState(runId: string, patch: Partial<RunRuntimeState>) {
        const next = { ...this.#runState(runId), ...patch };

        if (!next.stopping && !next.retired && !next.stop && !next.quarantine && next.haltBoundaries === 0)
            this.#runs.delete(runId);
        else
            this.#runs.set(runId, next);
    }

    #isolatedRun(runId: string) {
        const state = this.#runState(runId);

        return state.retired || state.stop !== null || state.haltBoundaries > 0 || state.quarantine !== null;
    }

    #acceptsTurns(runId: string) {
        return !this.#stopped && !this.#runState(runId).stopping && this.#runAvailable(runId);
    }

    #beginRunStop(runId: string, retire: boolean) {
        const existing = this.#runState(runId).stop;

        if (existing)
            return existing.promise;

        if (this.#stopped)
            return this.#stopPromise ?? Promise.resolve();

        return this.#rememberRunStop(runId, retire, this.#stopOneRun(runId, retire));
    }

    #rememberRunStop(runId: string, retire: boolean, promise: Promise<void>) {
        const entry = { retire, promise };
        this.#updateRunState(runId, { stop: entry });
        void promise.catch(() => {
            if (this.#runState(runId).stop === entry)
                this.#updateRunState(runId, { stop: null });
        });

        return promise;
    }

    async haltRun(
        runId: string,
        whileHalted?: (runtimeStopped: Promise<void>, runtimeSettled: Promise<void>) => void | Promise<void>,
    ) {
        const previousSettlement = this.#runState(runId).quarantine?.promise;
        const promise = this.#beginRunStop(runId, this.#runState(runId).retired);
        const runtimeStopped = promise;
        this.#updateRunState(runId, { haltBoundaries: this.#runState(runId).haltBoundaries + 1 });
        let driverSettlement: Promise<void> | undefined;
        const settlementStarted = promise.catch(() => undefined).then(() => {
            driverSettlement = this.#driverSettlement(runId);

            if (driverSettlement && !this.#runState(runId).quarantine)
                this.quarantineRun(runId, driverSettlement);
        });
        const runtimeSettled: Promise<void> = Promise.allSettled([settlementStarted.then(() => driverSettlement), previousSettlement]).then(() => undefined);

        try {
            const results = await Promise.allSettled([
                promise,
                settlementStarted,
                ...(whileHalted ? [Promise.resolve().then(() => whileHalted(runtimeStopped, runtimeSettled))] : []),
            ]);
            const failures = results
                .filter((result): result is PromiseRejectedResult => result.status === "rejected")
                .map((result) => result.reason);

            if (failures.length === 1)
                throw failures[0];

            if (failures.length > 1)
                throw new AggregateError(failures, `Run ${runId} could not be halted completely.`);
        } finally {
            const state = this.#runState(runId);

            if (!state.retired && state.stop?.promise === promise)
                this.#updateRunState(runId, { stop: null });

            this.#updateRunState(runId, { haltBoundaries: Math.max(0, this.#runState(runId).haltBoundaries - 1) });
            this.#releaseRunBlock(runId);
        }
    }

    quarantineRun(runId: string, until: Promise<void>): void {
        if (this.#runState(runId).haltBoundaries === 0)
            throw new Error(`Run ${runId} can only be quarantined within an active stop boundary.`);

        const quarantine = { promise: until };
        if (!this.#runState(runId).retired)
            this.#updateRunState(runId, { quarantine });

        // The quarantine lasts while cleanup runs; a failed cleanup is reported and does not block the run for good.
        const lift = () => {
            if (this.#runState(runId).quarantine !== quarantine)
                return;

            this.#updateRunState(runId, { quarantine: null });
            this.#releaseRunBlock(runId);
        };
        void until.then(lift, (error: unknown) => {
            this.#onError(error);
            lift();
        });
    }

    #releaseRunBlock(runId: string): void {
        if (this.#isolatedRun(runId))
            return;

        this.#updateRunState(runId, { stopping: false });
        if (this.#unsubscribe)
            this.#scanRun(runId);
    }

    #driverSettlement(runId: string): Promise<void> | undefined {
        const settlements: Promise<void>[] = [];

        for (const driver of this.#uniqueLifecycles()) {
            try {
                const settlement = driver.waitForRunSettlement?.(runId);

                if (settlement)
                    settlements.push(settlement);
            } catch (error) {
                this.#onError(error);
            }
        }

        if (settlements.length === 0)
            return undefined;

        return Promise.allSettled(settlements).then((results) => {
            for (const result of results) {
                if (result.status === "rejected")
                    this.#onError(result.reason);
            }
        });
    }

    stop() {
        if (this.#stopPromise)
            return this.#stopPromise;

        const promise = this.#stopScheduler();
        this.#stopPromise = promise;
        void promise.catch(() => {
            if (this.#stopPromise === promise)
                this.#stopPromise = null;
        });

        return promise;
    }

    async #stopScheduler() {
        if (!this.#stopped) {
            this.#stopped = true;
            this.#unsubscribe?.();
            this.#unsubscribe = null;

            for (const entry of this.#active.values()) {
                const turnId = this.#runningTurnId(entry.runId, entry.actorId);
                if (turnId && !this.#interruptions.has(keyOf(entry.runId, entry.actorId)) && this.#acceptsShutdownRecovery(entry.runId, entry.actorId))
                    this.#interruptions.set(keyOf(entry.runId, entry.actorId), {
                        turnId,
                        context: { actorId: entry.actorId, commandId: `scheduler:${turnId}:shutdown` },
                        reason: "The turn was interrupted because the server stopped.",
                        cause: "server-stop",
                    });
                entry.controller.abort();
            }
        }

        await this.waitForIdle();
        await Promise.allSettled([...this.#runs.values()].flatMap((state) => state.stop ? [state.stop.promise] : []));
        const results = await Promise.allSettled([
            this.#waitForRunQuarantines(),
            ...this.#uniqueLifecycles().map(async (driver) => {
                await driver.shutdown?.();

                if (driver.shutdown)
                    this.#settleAgentDisposals(driver);
            }),
        ]);
        const failures = results
            .filter((result): result is PromiseRejectedResult => result.status === "rejected")
            .map((result) => result.reason);

        if (failures.length === 1)
            throw failures[0];

        if (failures.length > 1)
            throw new AggregateError(failures, "Scheduler shutdown failed.");

        this.#throwPendingAgentDisposals();
    }

    #acceptsShutdownRecovery(runId: string, actorId: string): boolean {
        const actor = this.#actor(runId, actorId);
        return !this.#runState(runId).stopping && actor?.lifecycle.kind === "running"
            && !this.#runtime.view(runId).stopped && !this.#active.get(keyOf(runId, actorId))?.controller.signal.aborted;
    }

    async #waitForRunQuarantines() {
        const waited = new Set<RunQuarantine>();

        for (;;) {
            const pending = [...this.#runs.values()]
                .flatMap((state) => state.quarantine ? [state.quarantine] : [])
                .filter((entry) => !waited.has(entry));

            if (pending.length === 0)
                return;

            pending.forEach((entry) => waited.add(entry));
            await Promise.allSettled(pending.map((entry) => entry.promise));
        }
    }

    async #stopOneRun(runId: string, retire: boolean) {
        this.#updateRunState(runId, { stopping: true });
        const drivers = this.#uniqueLifecycles();
        const idle = this.#waitForRunIdle(runId);
        const stoppingDrivers = Promise.allSettled(drivers.map((driver) => Promise.resolve().then(() =>
            retire ? driver.disposeRun?.(runId) : driver.haltRun?.(runId))));

        await idle;
        await this.#retryAgentDisposals(runId);
        const results = await stoppingDrivers;
        await this.#waitForRunIdle(runId);
        const failures = results.flatMap((result, index) => {
            if (result.status === "rejected")
                return [result.reason];

            const driver = drivers[index];
            if (driver && (retire ? driver.disposeRun : driver.haltRun))
                this.#settleAgentDisposals(driver, runId);

            return [];
        });

        try {
            this.#throwPendingAgentDisposals(runId);
        } catch (error) {
            failures.push(error);
        }

        if (failures.length > 0)
            throw new AggregateError(
                failures,
                `Failed to stop ${failures.length} runtime branch(es) for run ${runId}: ${failures.map(errorMessage).join("; ")}`,
            );
    }

    async #waitForRunIdle(runId: string) {
        for (;;) {
            const active = [...this.#active.values()].filter((entry) => entry.runId === runId);
            const lifecycle = [...this.#lifecycle].filter((entry) => entry.runId === runId);

            if (active.length === 0 && lifecycle.length === 0)
                return;

            for (const entry of active)
                entry.controller.abort();

            await Promise.allSettled([
                ...active.map((entry) => entry.promise),
                ...lifecycle.map((entry) => entry.promise),
            ]);
        }
    }

    #reviveAgentRuntime(runId: string, actorId: string) {
        const actor = this.#actor(runId, actorId);

        if (!actor || !isAutomated(actor.execution.driver.kind))
            return;

        const driver = this.#driverFor(actor);

        if (!driver?.reviveAgent)
            return;

        const pending = this.#pendingAgentDisposals.get(keyOf(runId, actorId));
        const revive = () => driver.reviveAgent?.(runId, actorId);

        if (pending?.promise)
            void pending.promise.then(revive, revive);
        else
            revive();
    }

    #disposeAgentRuntime(runId: string, actorId: string) {
        const key = keyOf(runId, actorId);
        const active = this.#active.get(key);
        active?.controller.abort();
        const actor = this.#actor(runId, actorId);

        if (!actor) return;
        const driver = this.#driverFor(actor);
        const remaining = new Set<RuntimeLifecycle>([
            ...(driver?.disposeAgent ? [driver] : []),
            ...(this.#runtime.actorProgramLifecycle?.stopActor ? [this.#programLifecycle] : []),
        ]);
        if (remaining.size === 0 || this.#pendingAgentDisposals.has(key)) return;

        const pending: PendingAgentDisposal = {
            runId, actorId, remaining,
            dispose: async () => {
                const results = await Promise.allSettled([...remaining].map(async (runtime) => {
                    await runtime.disposeAgent?.(runId, actorId);
                    remaining.delete(runtime);
                }));
                const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected").map((result) => result.reason);
                if (failures.length === 1) throw failures[0];
                if (failures.length > 1) throw new AggregateError(failures, `Actor ${actorId} cleanup failed.`);
            },
            promise: null, lastError: null,
        };
        this.#pendingAgentDisposals.set(key, pending);

        const lifecycle = {
            runId,
            promise: Promise.resolve(active?.promise)
                .then(async () => {
                    const succeeded = await this.#attemptAgentDisposal(key, pending);

                    if (!succeeded)
                        await this.#attemptAgentDisposal(key, pending);
                })
                .then(() => undefined),
        };
        this.#lifecycle.add(lifecycle);
        void lifecycle.promise.finally(() => this.#lifecycle.delete(lifecycle));
    }

    async #attemptAgentDisposal(key: string, entry: PendingAgentDisposal) {
        if (entry.promise)
            return entry.promise;

        const promise: Promise<boolean> = Promise.resolve()
            .then(entry.dispose)
            .then(() => {
                if (this.#pendingAgentDisposals.get(key) === entry)
                    this.#pendingAgentDisposals.delete(key);

                entry.lastError = null;

                return true;
            })
            .catch((error: unknown) => {
                entry.lastError = error;
                this.#onError(error);

                return false;
            });
        entry.promise = promise;
        void promise.finally(() => {
            if (entry.promise === promise)
                entry.promise = null;
        });

        return promise;
    }

    async #retryAgentDisposals(runId?: string) {
        const pending = [...this.#pendingAgentDisposals.entries()].filter(
            ([, entry]) => runId === undefined || entry.runId === runId,
        );
        await Promise.all(pending.map(([key, entry]) => this.#attemptAgentDisposal(key, entry)));
    }

    #settleAgentDisposals(runtime: RuntimeLifecycle, runId?: string) {
        for (const [key, entry] of this.#pendingAgentDisposals) {
            if (runId !== undefined && entry.runId !== runId) continue;
            entry.remaining.delete(runtime);
            if (entry.remaining.size === 0) this.#pendingAgentDisposals.delete(key);
        }
    }

    #throwPendingAgentDisposals(runId?: string) {
        const pending = [...this.#pendingAgentDisposals.values()].filter(
            (entry) => runId === undefined || entry.runId === runId,
        );

        if (pending.length === 0)
            return;

        throw new AggregateError(
            pending.map((entry) => entry.lastError ?? new Error(`Disposal of actor ${entry.actorId} is still pending.`)),
            `Failed to dispose ${pending.length} actor runtime(s)${runId ? ` for run ${runId}` : ""}.`,
        );
    }

    #uniqueLifecycles(): RuntimeLifecycle[] {
        return [...new Set([...Object.values(this.#drivers).filter((driver) => driver !== undefined), ...this.#runtimes.values()]),
            ...(this.#runtime.actorProgramLifecycle ? [this.#programLifecycle] : [])];
    }

    #scanRun(runId: string) {
        if (!this.#acceptsTurns(runId) || !this.#journal.hasRun(runId))
            return;

        const view = this.#runtime.view(runId);

        if (view.stopped)
            return;

        for (const actor of view.actors) {
            const input = view.inputs
                .filter((entry) => entry.actorId === actor.id && isPendingActorInput(entry))
                .sort((left, right) => Number(typeof right.origin === "object") - Number(typeof left.origin === "object")
                    || left.sequence - right.sequence)[0];

            if (
                actor.kind !== "human" &&
                isAutomated(actor.execution.driver.kind) &&
                actor.lifecycle.kind === "idle" &&
                !actor.held &&
                !this.#toolChecks.has(keyOf(runId, actor.id)) &&
                input
            )
                this.#launch(runId, actor.id, input.id, view.revision);
        }
    }

    /** A requested tool name that no host function resolves, not even as unavailable, stops a scheduled actor before its first turn. */
    #checkToolNames(runId: string, actorId: string) {
        if (!this.#acceptsTurns(runId)) return;
        const actor = this.#equippedActor(runId, actorId);

        if (!actor || !isAutomated(actor.execution.driver.kind) || actor.toolNames === null || actor.toolNames.length === 0)
            return;

        const key = keyOf(runId, actorId);
        const check = this.#unknownToolNames(runId, actor)
            .then((unknown) => {
                const current = this.#actor(runId, actorId);

                if (!this.#acceptsTurns(runId) || unknown.length === 0 || !current || current.lifecycle.kind === "stopped")
                    return;

                const reason = `No host function resolves the tools ${unknown.join(", ")}; `
                    + `@${addressOf(current)} was therefore stopped. Check the names in toolNames or load the plugin that provides them.`;
                const state = this.#runtime.state(runId);
                this.#runtime.stopActor(
                    { actorId: state.ownerId, commandId: `scheduler:unknown-tools:${actorId}:${state.revision}` },
                    runId,
                    actorId,
                    reason,
                );
            })
            .catch((error: unknown) => this.#onError(error))
            .finally(() => {
                this.#toolChecks.delete(key);

                if (this.#stopped)
                    return;

                try {
                    this.#scanRun(runId);
                } catch (error) {
                    this.#onError(error);
                }
            });
        this.#toolChecks.set(key, check);
    }

    async #unknownToolNames(runId: string, actor: ExecutableActor): Promise<string[]> {
        const workspace = this.#workspaceToolNaming?.agentToolNames(actor.execution.driver.kind);
        const known = new Set<string>(workspace ? [...workspace.read, ...workspace.write, ...workspace.execute] : []);
        const registry = this.#registry ?? new ToolRegistry();
        const resolved = await registry.resolve({
            runId,
            actorId: actor.id,
            turnId: null,
            actor,
            view: this.#runtime.view(runId),
            workspace: this.#workspaces.ensure(runId, actor.execution.workspacePath),
        }, (tool) => known.add(tool.name));

        for (const tool of resolved)
            known.add(tool.name);

        return (actor.toolNames ?? []).filter((name) => !known.has(name));
    }

    #launch(runId: string, actorId: string, inputId: string, revision: number) {
        const key = keyOf(runId, actorId);

        if (this.#active.has(key) || !this.#acceptsTurns(runId) || this.#blocked.get(key) === revision)
            return;

        const controller = new AbortController();
        const promise = Promise.resolve()
            .then(() => this.#runTurn(runId, actorId, inputId, controller, revision))
            .then(async (idle) => {
                if (!idle || controller.signal.aborted || !this.#acceptsTurns(runId)
                    || !this.#runtime.select(runId, (state) => canCompactAfterTurn(state, actorId, idle.turnId))) return;
                this.#active.get(key)!.compactingWhileIdle = true;
                for (const event of this.#runtime.recentEvents(runId)) {
                    if (event.type === "turn.finished" && event.payload.turnId === idle.turnId) {
                        await idle.compact(controller.signal, event.eventId);
                        return;
                    }
                }
                throw new Error(`Turn ${idle.turnId} has no finish event for idle compaction.`);
            })
            .catch((error: unknown) => {
                this.#blocked.set(key, revision);
                this.#onError(error);
            })
            .finally(() => {
                this.#active.delete(key);
                this.#interruptions.delete(key);

                if (this.#stopped)
                    return;

                try {
                    this.#scanRun(runId);
                } catch (error) {
                    this.#onError(error);
                }
            });
        this.#active.set(key, { runId, actorId, controller, compactingWhileIdle: false, promise });
    }

    async #runTurn(
        runId: string,
        actorId: string,
        inputId: string,
        controller: AbortController,
        revision: number,
    ) {
        if (!this.#acceptsTurns(runId))
            return;

        const idle = this.#actor(runId, actorId);
        const current = this.#runtime.view(runId);
        const pending = current.inputs.find(
            (entry) => entry.id === inputId && entry.actorId === actorId && isPendingActorInput(entry),
        );

        if (!idle || !isAutomated(idle.execution.driver.kind) || idle.lifecycle.kind !== "idle" || idle.held || current.stopped || !pending)
            return;

        const turn = claimTurn(
            this.#runtime,
            runId,
            actorId,
            inputId,
            `scheduler:start:${actorId}:${inputId}:${revision}`,
        );
        this.#live?.publish(runId, actorId, { kind: "turn-started", turnId: turn.turnId });
        const turnTimeoutMs = idle.execution.turnTimeoutMs;
        let timeout: ReturnType<typeof setTimeout> | null = null;
        let ended = false;
        const progress = () => {
            if (!turnTimeoutMs || ended || controller.signal.aborted)
                return;
            if (timeout)
                clearTimeout(timeout);
            timeout = setTimeout(() => controller.abort(new TurnTimeoutError(turnTimeoutMs)), turnTimeoutMs);
        };
        progress();
        const unsubscribeProgress = turnTimeoutMs ? this.#journal.subscribe((events) => {
            const own = events.filter((event) => event.runId === runId
                && "turnId" in event.payload
                && event.payload.turnId === turn.turnId);

            if (own.some((event) => event.type === "turn.finished" || event.type === "turn.interrupted"))
                ended = true;
            else if (own.some((event) => event.actorId === actorId && turnProgressEvents.has(event.type)))
                progress();
        }) : null;

        try {
            const actor = this.#actor(runId, actorId);
            const equipped = this.#equippedActor(runId, actorId);
            const driverRef = actor?.execution.driver;

            if (!actor || !equipped || !driverRef || driverRef.kind === "manual")
                throw new Error(`Actor ${actorId} lost its driver before turn ${turn.turnId}.`);

            const driver = driverRef.kind === "external" ? this.#requiredRuntime(driverRef.config.runtime) : this.#requiredDriver(driverRef.kind);
            const selection = driverRef.kind === "agent" ? this.#selectionFor(turn, actor) : null;

            if (actor.kind === "agent"
                && actor.toolNames?.length === 0
                && driver.supportsPlainLlm !== true)
                throw new Error(
                    `Driver ${driverRef.kind} cannot guarantee a plain LLM without intrinsic tools.`,
                );

            if (typeof turn.input.origin === "object") {
                if (timeout) clearTimeout(timeout);
                timeout = null;
                await this.#workspaces.waitUntilReady?.(runId, controller.signal);
                controller.signal.throwIfAborted();
                progress();
            }
            const prepared = await this.#prepareTurn(turn, actor, equipped, driverRef.kind, controller.signal, progress);
            if (controller.signal.aborted || !this.#acceptsTurns(runId)) {
                this.#interrupt(turn, cancellationReason(controller.signal), controller.signal.reason instanceof TurnTimeoutError);
                return;
            }
            const result = driverRef.kind === "agent"
                ? await this.#requiredDriver("agent").runTurn(this.#agentRequest(turn, actor, selection!, prepared, controller.signal), controller.signal)
                : driverRef.kind === "external"
                ? await this.#requiredRuntime(driverRef.config.runtime).runTurn(
                    { ...prepared.request, driverKind: "external", runtime: driverRef.config.runtime, instructions: actor.kind === "external" ? actor.prompt : "", tools: [] },
                    controller.signal,
                )
                : await this.#requiredDriver("script").runTurn(
                    {
                        ...prepared.request,
                        driverKind: "script",
                        invoke: (toolCallId: string, name: string, input: JsonValue) => prepared.toolset.invokeFunction(toolCallId, name, input),
                    },
                    controller.signal,
                );

            if (!this.#isRunning(turn))
                return;

            if (controller.signal.aborted || !this.#acceptsTurns(runId)) {
                this.#interrupt(turn, cancellationReason(controller.signal), controller.signal.reason instanceof TurnTimeoutError);

                return;
            }

            if (result.failure) {
                this.#fail(turn, result.failure, result.usage);

                return;
            }

            this.#finish(turn, result.usage);
            if (result.compactWhenIdle)
                return { turnId: turn.turnId, compact: result.compactWhenIdle };
        } catch (error) {
            const usage = (error as { usage?: TurnUsage }).usage;
            const message = controller.signal.aborted
                ? cancellationReason(controller.signal)
                : `The turn failed: ${errorMessage(error)}`;

            if (this.#isRunning(turn)) {
                if (controller.signal.aborted || !this.#acceptsTurns(runId))
                    this.#interrupt(turn, message, !controller.signal.aborted || controller.signal.reason instanceof TurnTimeoutError);
                else
                    this.#fail(turn, message, usage);
            }
        } finally {
            ended = true;
            unsubscribeProgress?.();
            if (timeout)
                clearTimeout(timeout);
        }
    }

    async warmUp(turn: ClaimedTurn, signal: AbortSignal): Promise<TurnUsage> {
        const actor = this.#actor(turn.runId, turn.actorId);
        const equipped = this.#equippedActor(turn.runId, turn.actorId);
        const driver = this.#requiredDriver("agent");

        if (actor?.kind !== "agent" || !equipped || actor.execution.driver.kind !== "agent")
            throw new Error(`Actor ${turn.actorId} is no model actor.`);

        if (!driver.warmUp)
            throw new Error("The agent driver cannot warm a prompt cache.");

        const prepared = await this.#prepareTurn(turn, actor, equipped, "agent", signal, () => {});
        return driver.warmUp(this.#agentRequest(turn, actor, this.#selectionFor(turn, actor), prepared, signal), signal);
    }

    #selectionFor(turn: ClaimedTurn, actor: ExecutableActor): ModelSelection {
        if (actor.execution.driver.kind !== "agent")
            throw new Error("Model choice requires a model actor");

        return { ...(this.#modelSelection ? this.#modelSelection(turn, actor) : actor.execution.driver.config) };
    }

    async #prepareTurn(turn: ClaimedTurn, actor: ExecutableActor, equipped: ExecutableActor, driverKind: AutomatedDriverKind, signal: AbortSignal, progress: () => void): Promise<PreparedTurn> {
        const { runId, actorId } = turn;
        const workspace = this.#workspaces.ensure(runId, actor.execution.workspacePath);
        const plain = equipped.toolNames?.length === 0;
        const toolset = await TurnToolset.create({
            runtime: this.#runtime,
            turn,
            catalog: this.#catalog,
            registry: driverKind === "external" ? { resolve: async () => [] } : this.#registry,
            workspace,
            signal,
            chapters: (toolNames) => this.#toolChapters(runId, actor, toolNames, toolset.functions),
        });
        const configuredWorkspace = this.#workspaceToolNaming?.agentToolNames(driverKind);
        const configuredWorkspaceNames = configuredWorkspace
            ? [...configuredWorkspace.read, ...configuredWorkspace.write, ...configuredWorkspace.execute]
            : [];
        const deniedWorkspaceTools = equipped.toolNames?.filter(
            (name) => configuredWorkspaceNames.includes(name) && !holdsUsable(equipped, "workspace.use"),
        ) ?? [];

        if (deniedWorkspaceTools.length > 0)
            throw new Error(
                `Actor ${actor.id} requested workspace tools without workspace.use: ${deniedWorkspaceTools.join(", ")}.`,
            );

        const resolvedToolNames = new Set(toolset.functions.map((tool) => tool.name));
        const unresolvedToolNames = actor.toolNames?.filter((name) => !resolvedToolNames.has(name)) ?? [];

        if (driverKind !== "agent" && unresolvedToolNames.length > 0)
            throw new Error(`Actor ${actor.id} requested unknown tools: ${unresolvedToolNames.join(", ")}.`);

        let emitted = 0;
        const next = () => emitted++;
        const startView = this.#runtime.view(runId);
        const request = {
            runId,
            agentId: actorId,
            turnId: turn.turnId,
            startedAt: turn.startedAt,
            input: turn.input,
            attachments: this.#attachmentsOf(runId, actorId, turn.input.artifactIds),
            prompt: renderedPromptFor(startView, actorId, turn.input),
            ...await this.#systemPromptFor(runId, actor, toolset.functions, plain),
            workspace,
            storeAttachment: (name: string, content: Uint8Array, reuseIdentical?: boolean) => this.#workspaces.storeAttachment(runId, name, content, reuseIdentical),
            tools: driverKind === "script" ? toolset.functions : toolset.tools,
            allowedToolNames: actor.toolNames?.length === 0 ? [] : equipped.toolNames,
            refreshTools: async () => {
                await toolset.refresh();
                return {
                    tools: toolset.tools,
                    functionNames: toolset.functions.map((tool) => tool.name),
                    ...await this.#systemPromptFor(runId, actor, toolset.functions, plain),
                };
            },
            emit: (driverEvent: DriverEvent) => this.#append(turn, next(), driverEvent),
            recordTool: (toolEvent: DriverToolEvent) => this.#appendTool(turn, next(), toolEvent),
            progress,
            publish: (liveEvent: LiveEvent) => {
                if (!("delta" in liveEvent) || liveEvent.delta.length > 0)
                    progress();
                this.#live?.publish(runId, actorId, liveEvent);
            },
        };

        return { request, toolset, startView, next };
    }

    #agentRequest(turn: ClaimedTurn, actor: ExecutableActor, selection: ModelSelection, prepared: PreparedTurn, signal: AbortSignal): TurnRequest<"agent"> {
        const { request, toolset, startView, next } = prepared;

        return {
            ...request,
            driverKind: "agent",
            selection,
            functionNames: toolset.functions.map((tool) => tool.name),
            orientation: [
                actor.kind === "agent" && toolset.functions.some((tool) => tool.name === "actor_list")
                    ? actorRosterText(startView, turn.actorId)
                    : "",
                this.#inputOrientation(turn.runId, turn.input),
            ].filter(Boolean).join("\n\n"),
            invoke: (toolCallId: string, name: string, input: JsonValue, modelContext?: string) => toolset.invoke(toolCallId, name, input, modelContext),
            claimSteering: () => this.#claimSteering(turn, signal),
            ...turnModelContext(this.#runtime, turn, next),
        };
    }

    #attachmentsOf(runId: string, actorId: string, artifactIds: readonly string[]): TurnAttachment[] {
        return artifactIds.map((artifactId) => {
            const { artifact, content } = this.#runtime.artifactContent(runId, artifactId, actorId);
            return { name: artifact.title, mediaType: artifact.mediaType, content };
        });
    }

    /** The oldest pending inputs join the running turn in journal order, up to the first one over the length limit. */
    #claimSteering(turn: ClaimedTurn, signal: AbortSignal): readonly SteeredInput[] {
        if (signal.aborted || !this.#acceptsTurns(turn.runId) || !this.#isRunning(turn))
            return [];

        const view = this.#runtime.view(turn.runId);

        if (view.stopped)
            return [];

        const pending = view.inputs
            .filter((entry) => entry.actorId === turn.actorId && isPendingActorInput(entry))
            .sort((left, right) => left.sequence - right.sequence)
            .map((entry) => deliveredInputOf(view, entry));
        const tooLong = pending.findIndex((entry) => entry.content.length > STEERING_MAX_CHARS);
        const joining = tooLong === -1 ? pending : pending.slice(0, tooLong);

        if (joining.length === 0)
            return [];

        const steered = this.#runtime.steerInputs(
            {
                actorId: turn.actorId,
                commandId: `scheduler:${turn.turnId}:steer:${joining[0]!.id}`,
                turnId: turn.turnId,
                correlationId: turn.turnId,
            },
            turn.runId,
            turn.actorId,
            { turnId: turn.turnId, inputIds: joining.map((entry) => entry.id) },
        );

        return joining.map(({ id }) => {
            const input = deliveredInputOf(steered, steered.inputs.find((entry) => entry.id === id)!);

            return {
                input,
                prompt: renderedPromptFor(steered, turn.actorId, input),
                orientation: this.#inputOrientation(turn.runId, input),
                attachments: this.#attachmentsOf(turn.runId, turn.actorId, input.artifactIds),
            };
        });
    }

    #requiredDriver<Kind extends AutomatedDriverKind>(kind: Kind): AgentDriver<Kind> {
        const driver = this.#drivers[kind];

        if (!driver)
            throw new Error(`Driver ${kind} is not registered.`);

        return driver;
    }

    #requiredRuntime(id: string): AgentDriver<"external"> {
        const driver = this.#runtimes.get(id);
        if (!driver) throw new Error(`External actor runtime ${id} is not configured.`);
        return driver;
    }

    #driverFor(actor: ExecutableActor): AgentDriver | undefined {
        const ref = actor.execution.driver;
        return ref.kind === "external" ? this.#runtimes.get(ref.config.runtime)
            : ref.kind === "manual" ? undefined : this.#drivers[ref.kind];
    }

    #actor(runId: string, actorId: string): ExecutableActor | null {
        const found = this.#runtime.view(runId).actors.find((entry) => entry.id === actorId);

        return found && found.kind !== "human" ? found : null;
    }

    #equippedActor(runId: string, actorId: string): ExecutableActor | null {
        const spawned = this.#journal.stateOf(runId)?.actors.get(actorId);
        if (!spawned || spawned.kind === "human") return null;
        return spawned.kind === "agent" && spawned.definition !== undefined ? this.#actor(runId, actorId) : spawned;
    }

    #isRunning(turn: ClaimedTurn) {
        const actor = this.#actor(turn.runId, turn.actorId);

        return actor?.lifecycle.kind === "running" && actor.lifecycle.turnId === turn.turnId;
    }

    #append(turn: ClaimedTurn, index: number, driverEvent: DriverEvent) {
        if (!this.#isRunning(turn))
            return;

        const context = {
            actorId: turn.actorId,
            commandId: `scheduler:${turn.turnId}:${driverEvent.kind}:${index}`,
            turnId: turn.turnId,
            correlationId: turn.turnId,
        };
        const payload = { turnId: turn.turnId, text: driverEvent.text };

        if (driverEvent.kind === "assistant-completed" || driverEvent.kind === "reasoning-completed")
            this.#runtime.appendExternalOutput(context, turn.runId, turn.actorId, { ...payload, reasoning: driverEvent.kind === "reasoning-completed" });
        else if (driverEvent.kind === "assistant-interrupted")
            this.#runtime.appendInterruptedModelOutput(context, turn.runId, turn.actorId, payload);
        else
            this.#runtime.appendRuntimeOutput(context, turn.runId, turn.actorId, driverEvent.isError ? { ...payload, isError: true } : payload);
    }

    #appendTool(turn: ClaimedTurn, index: number, event: DriverToolEvent) {
        if (!this.#isRunning(turn)) return;
        const context = {
            actorId: turn.actorId,
            commandId: `scheduler:${turn.turnId}:tool:${event.id}:${event.kind}:${index}`,
            turnId: turn.turnId,
            correlationId: event.id,
        };

        if (event.kind === "started")
            this.#runtime.startToolCall(context, turn.runId, turn.actorId, {
                turnId: turn.turnId,
                toolCallId: event.id,
                name: event.name,
                input: event.input,
            });
        else if (event.kind === "completed")
            this.#runtime.completeToolCall(context, turn.runId, turn.actorId, {
                turnId: turn.turnId,
                toolCallId: event.id,
                name: event.name,
                output: event.output,
            });
        else
            this.#runtime.failToolCall(context, turn.runId, turn.actorId, {
                turnId: turn.turnId,
                toolCallId: event.id,
                name: event.name,
                error: event.error,
            });
    }

    #finish(turn: ClaimedTurn, usage: TurnUsage) {
        const openCalls = this.#openToolCalls(turn);

        if (openCalls.length > 0) {
            this.#fail(
                turn,
                `Turn ended with unfinished tool calls: ${openCalls.map((call) => call.id).join(", ")}.`,
                usage,
            );

            return;
        }

        this.#runtime.finishTurn(
            {
                actorId: turn.actorId,
                commandId: `scheduler:${turn.turnId}:finish:completed`,
                turnId: turn.turnId,
                correlationId: turn.turnId,
            },
            turn.runId,
            turn.actorId,
            { turnId: turn.turnId, outcome: "completed", usage },
        );
        this.#live?.publish(turn.runId, turn.actorId, {
            kind: "turn-finished",
            turnId: turn.turnId,
            outcome: "completed",
        });
    }

    #fail(turn: ClaimedTurn, message: string, usage: TurnUsage | undefined) {
        if (!this.#isRunning(turn))
            return;

        try {
            this.#append(turn, Number.MAX_SAFE_INTEGER, { kind: "runtime", text: message, isError: true });
            this.#runtime.finishTurn(
                {
                    actorId: turn.actorId,
                    commandId: `scheduler:${turn.turnId}:finish:failed`,
                    turnId: turn.turnId,
                    correlationId: turn.turnId,
                },
                turn.runId,
                turn.actorId,
                { turnId: turn.turnId, outcome: "failed", reason: message, ...(usage ? { usage } : {}) },
            );
            this.#live?.publish(turn.runId, turn.actorId, {
                kind: "turn-finished",
                turnId: turn.turnId,
                outcome: "failed",
            });
        } catch (error) {
            if (this.#isRunning(turn))
                this.#onError(error);
        }
    }

    #interrupt(turn: ClaimedTurn, reason: string, isError: boolean) {
        if (!this.#isRunning(turn))
            return;

        const requested = this.#interruptions.get(keyOf(turn.runId, turn.actorId));
        const interruption: TurnInterruption = requested?.turnId === turn.turnId
            ? requested
            : {
                context: {
                    actorId: turn.actorId,
                    commandId: `scheduler:${turn.turnId}:interrupt`,
                    turnId: turn.turnId,
                    correlationId: turn.turnId,
                },
                reason,
                ...(isError ? { cause: "error" } : {}),
            };

        try {
            this.#runtime.interruptTurn(
                interruption.context,
                turn.runId,
                turn.actorId,
                { turnId: turn.turnId, reason: interruption.reason,
                    ...(interruption.cause ? { cause: interruption.cause } : {}) },
            );
            this.#live?.publish(turn.runId, turn.actorId, {
                kind: "turn-finished",
                turnId: turn.turnId,
                outcome: "abandoned",
            });
        } catch (error) {
            if (this.#isRunning(turn))
                this.#onError(error);
        }
    }

    #openToolCalls(turn: ClaimedTurn) {
        return this.#runtime.view(turn.runId).turns
            .find((entry) => entry.id === turn.turnId)?.toolCalls
            .filter((call) => call.status === "running") ?? [];
    }
}
