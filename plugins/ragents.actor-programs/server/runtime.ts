import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { lstatSync, readFileSync, renameSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Type, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { actorByHandle, actorDescriptionMaxLength, addressFrom, addressOf, assertJsonValue, canonicalHash, defineRunFunction, defineToolAvailability, emptyUsage, freeRoomName, handleKey, inheritedGrants, runCapabilityContractHash, scriptInputOf, schemaComplaints, type AccessContext, type Actor, type ActorInput, type ActorProgramExecutor, type RunFunction, type CommandContext, type ExecutableActor, type JsonValue, type OperationContext, type Orchestration, type PluginContext, type RunCapabilityDescriptor, type RunView, type TurnRequest, type TurnResult, } from "@ragents/engine";
import { ACTOR_PROGRAMS_STATE_ID, ACTOR_INVOCATIONS_STATE_ID, ACTOR_SCRIPT_STATE_ID, ACTOR_STATE_ID, relativeName, resolveActorView, type ActorDataState, type ActorFunctionDefinition, type ActorFunctionInvocation, type ActorPackageOrigin, type ActorProgramDefinition, type ActorProgramIdentity, type ActorProgramState, type ActorScriptDelivery, type ActorScriptPackage, type ActorScriptState, type ActorTriggerProgress, type ActorViewListing, } from "@ragents/host/plugin-support/actor-programs/contract.js";
import type { ActivatedActorProgram, ActorProgramSource, ActorProgramsService, ActorViewReference, NamedAppSource, RunScriptSources, RunScriptStartInput } from "@ragents/host/plugin-support/actor-programs/service.js";
import { jsonValue, jsonBytes, MAX_INVOCATIONS_STATE_BYTES } from "./limits.js";
import { agentResultText, finishesOf, MAX_OPEN_STARTS, scriptResultContent, scriptStateOf, type ScriptFinish } from "./script-state.js";
import { agentCapabilityBinding, operatorCapabilityBinding } from "./capability-resolver.js";
import type { ActorOperationPort } from "./operations.js";
import { compileClientProjectAsync, installClientSdk } from "@ragents/host/plugin-support/actor-programs/client-compiler.js";
import { compileAppBackend, describeRunScript, installServerSdk, packageIdentity, prepareAppProject, prepareAppWorkspace, projectSourceFiles, readAppPackage, typecheckServerProjectAsync, type AppContract } from "@ragents/host/plugin-support/actor-programs/app-project.js";
import type { ProgramBuildCache } from "@ragents/host/plugin-support/actor-programs/build-cache.js";
import { scriptParametersOf, type ScriptParameters } from "@ragents/host/plugin-support/actor-programs/script-parameters.js";
import { syncWorkspaceOwnership } from "@ragents/host/plugin-support/workspace-ownership.js";
import { runManagedProcess, sandboxedLaunch, type ProcessSandbox, type WorkspaceProcessContext } from "@ragents/workspace-executor";
import { runModuleTemplates, templateById, templateFiles } from "./templates.js";
import { createTestReport, testReporterArgument } from "./test-report.js";
import { FRAME_BODY_CLASS, FRAME_DOCUMENT_CLASS, FRAME_ROOT_CLASS } from "@ragents/host/plugin-support/actor-programs/client-runtime.js";
import { buildTailwind } from "@ragents/host/plugin-support/actor-programs/tailwind.js";
import type { AskService } from "@ragents/plugins/ragents.ask/server/contract.js";
import { grantedPermissions, permittedFileHash, ungrantedHelpers, watchedFolders } from "./permissions.js";
import { programSummaryOf } from "./program-state.js";
import type { ProgramFile, ProgramOutcome, ProgramWorld } from "@ragents/host/plugin-support/actor-programs/program-runner.js";
import { normalizeTriggers, serverTimeZone } from "./schedule.js";
import { acceptedTriggerOf, ProgramTriggers, type ProgramTriggerOptions } from "./triggers.js";
import { actorProgramManagementToolNames } from "./tool-contributor.js";
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
/** A package key names its room like an address does: room.name in a room, the bare name in the main room. */
const KEY = /^(?:[a-z][a-z0-9-]{0,63}\.)?[a-z][a-z0-9-]{0,63}$/;
const keyOf = (room: string | null, name: string): string => room === null ? name : `${room}.${name}`;
const roomOfKey = (key: string): string | null => key.includes(".") ? key.slice(0, key.indexOf(".")) : null;
const nameOfKey = (key: string): string => key.slice(key.indexOf(".") + 1);
/** A room shares names with itself and with the main room, whose names every room sees. */
const sharesNames = (room: string | null, other: string | null): boolean => room === null || other === null || room === other;
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
const maxShownComplaints = 10;
const maxComplaintLength = 240;
/** A failed check names the count and the first complaints; `lines` keeps all of them for actor_program_diagnostics. */
const checkFailure = (title: string, lines: readonly string[], fallback: string): Error => {
    const all = [...new Set(lines.map((line) => line.trim()).filter((line) => line !== ""))];
    if (all.length === 0)
        return new Error(fallback);
    const shown = all.slice(0, maxShownComplaints).map((line) => line.length > maxComplaintLength ? `${line.slice(0, maxComplaintLength - 3)}...` : line);
    const omitted = all.length - shown.length;
    return Object.assign(new Error([
        `${title}: ${all.length} errors.`,
        ...shown,
        ...(omitted > 0 ? [`... and ${omitted} more; all with actor_program_diagnostics.`] : []),
    ].join("\n")), { lines: all });
};
const actorDescriptionOf = (text: string | undefined): string | undefined => {
    const line = (text ?? "").replace(/\s+/g, " ").trim();
    return line.length <= actorDescriptionMaxLength ? line || undefined : `${line.slice(0, actorDescriptionMaxLength - 3).trimEnd()}...`;
};
/** What an isolated package may not declare: tools that run code or reach files beside its own boundary. */
const isolationBreaking = new Set(["read", "write", "edit", "bash", "typescript_eval", "agent_spawn", "plugin_state_write", ...actorProgramManagementToolNames]);
const exposed = defineToolAvailability({ availability: "conditional", availabilityDetail: "Published function of an active actor in the run." }, () => true);
const objectSchema = { type: "object", additionalProperties: true };
const checked = (schema: object, value: unknown, label: string): JsonValue => {
    const result = jsonValue(value, label);
    if (!Value.Check(schema as TSchema, result))
        throw new Error(`${label}: ${schemaComplaints(schema as TSchema, result)}`);
    return result;
};
const safePath = (name: string): string => {
    if (!name || path.isAbsolute(name) || name.includes("\\") || name.includes("\0") || name.split("/").some((part) => !part || part === "." || part === ".."))
        throw new Error(`Invalid package path ${name}.`);
    return name;
};
const inside = async (directory: string, relative: string): Promise<string> => {
    const root = await realpath(directory);
    const file = await realpath(path.join(root, safePath(relative)));
    if (!file.startsWith(`${root}${path.sep}`))
        throw new Error(`Package path ${relative} is outside the package.`);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 2000000)
        throw new Error(`Invalid or too large package file ${relative}.`);
    return readFile(file, "utf8");
};
const occupied = (file: string): boolean => {
    try {
        lstatSync(file);
        return true;
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
            return false;
        throw error;
    }
};
const packageExists = (name: string): Error => new Error(`The package ${name} already exists.`);
// Check and rename synchronously one after the other, because rename silently replaces an empty target folder.
const commitPackage = (staged: string, directory: string, name: string): void => {
    if (occupied(directory))
        throw packageExists(name);
    try {
        renameSync(staged, directory);
    }
    catch (error) {
        if (["EEXIST", "ENOTEMPTY", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? ""))
            throw packageExists(name);
        throw error;
    }
};
const sameOrigin = (left: ActorPackageOrigin, right: ActorPackageOrigin): boolean =>
    left.kind === "script" ? right.kind === "script" && left.entryId === right.entryId : right.kind === "shared" && left.pluginId === right.pluginId;
const originText = (origin: ActorPackageOrigin | undefined): string =>
    !origin ? "that no run script installed" : origin.kind === "script" ? `from the run script ${origin.entryId}` : `shared by ${origin.pluginId}`;
/** A package the host installs for a run script, with the origin it records. */
interface OriginPackage { name: string; files: readonly ActorProgramSource[]; origin: ActorPackageOrigin }
/** The room a run script's setup actor opens with its creation. */
interface ActorPlacement { kind: "open"; name: string; origin: string | null }
/** How an activation runs: idle wants a quiet actor, reference names the actor to bind, placement opens a script's room, targetRoom keeps the room the declared targets resolve from instead of the caller's, and grantor gives the permissions instead of the caller. */
interface Activation { readonly idle: boolean; readonly signal?: AbortSignal | undefined; readonly reference?: string | undefined; readonly placement?: ActorPlacement | undefined; readonly targetRoom?: string | null | undefined; readonly policy?: PackagePolicy; readonly grantor?: Grantor }
type PackagePolicy = Parameters<ActorProgramsService["copyPackage"]>[1];
/** The actor that grants a package its permissions, in its own run. */
interface Grantor { readonly runId: string; readonly actorId: string }
/** What a claim wrote for a name and what it replaced; a release restores only a record nobody changed since. */
interface Claim { name: string; claimed: ActorScriptPackage; previous: ActorScriptPackage | undefined }
/** A name reserved by a shared package that the run holds for something else. */
const foreignShared = (name: string, pluginId: string, record: ActorScriptPackage | undefined): Error => {
    const holder = !record ? "that the host did not install" : sameOrigin(record.origin, { kind: "shared", pluginId }) ? "that was changed in the run" : originText(record.origin);
    return new Error(`${name} is the shared actor package of ${pluginId}, but this run has a package ${name} ${holder}; the host neither uses nor replaces it. Remove or rename that package.`);
};
/** A function published as a tool for every actor reaches the actors of its package's room, a main room package's every actor. */
const reachesTools = (program: ActorProgramDefinition, room: string | null): boolean => {
    const own = roomOfKey(program.name);
    return own === null || own === room;
};
/** Who a published tool reaches: its target actors, or without targets the actors of its package's room. */
interface ToolReach { readonly room: string | null; readonly targets: readonly string[] | null }
/** Whether two published tools can reach one actor: a shared target, a target in the room of the other, or rooms that share names. */
const reachSameActor = (left: ToolReach, right: ToolReach, roomOfActor: (actorId: string) => string | null): boolean => {
    const reaches = (reach: ToolReach, actorId: string) => reach.targets ? reach.targets.includes(actorId) : reach.room === null || reach.room === roomOfActor(actorId);
    return left.targets === null && right.targets === null
        ? sharesNames(left.room, right.room)
        : (left.targets ?? []).some((actorId) => reaches(right, actorId)) || (right.targets ?? []).some((actorId) => reaches(left, actorId));
};
/** The room an active package's declared targets resolve from; an activation before it was recorded reads from the package's room. */
const targetRoomOf = (program: ActorProgramDefinition): string | null => program.targetRoom === undefined ? roomOfKey(program.name) : program.targetRoom;
const descriptor = (tool: RunFunction): RunCapabilityDescriptor => ({ id: tool.name, label: tool.label, description: tool.description, schema: tool.schema, resultSchema: tool.resultSchema });
interface BackendBinding {
    id: string;
    kind: "tool" | "app-action" | "input";
    principal: {
        id: string;
        kind: "agent" | "script" | "operator";
    };
    output?: string[];
    descriptorsFor: (capabilityIds: readonly string[]) => readonly RunCapabilityDescriptor[];
    call: (name: string, input: JsonValue, index: number) => Promise<JsonValue>;
}
interface CapabilityContract {
    capabilityIds: string[];
    capabilityContractHash: string;
}
interface InvocationState {
    version: 1;
    invocations: ActorFunctionInvocation[];
    requestIds: string[];
}
interface CompiledProgram {
    directory: string;
    files: ActorProgramSource[];
    definition: ActorProgramDefinition;
    backendJavaScript?: string;
    frameStyles: string;
    clients: {
        file: string;
        javaScript: string;
    }[];
    createActor: boolean;
}
export interface ActorProgramRuntimeOptions {
    runtime: () => Orchestration;
    agentToolsFor: (runId: string, actorId: string, provisional?: ExecutableActor) => Promise<readonly RunFunction[]>;
    askService: () => AskService;
    reservedToolNames: () => readonly string[];
    /** Programs, tests, and builds run on the server, even with a workspace on a workstation. */
    serverProcessContextFor: (runId: string) => Promise<WorkspaceProcessContext>;
    isolatedProcessContextFor?: (runId: string, directories: readonly string[], readable: readonly string[]) => Promise<WorkspaceProcessContext>;
    /** The sandbox for reading a run script's contract before any run exists. */
    isolatedSandbox: (writable: readonly string[], readable: readonly string[]) => Promise<ProcessSandbox | undefined>;
    operations: ActorOperationPort;
    directoryFor: (runId: string) => string;
    scriptSources: (entryId: string, name: string) => readonly ActorProgramSource[] | undefined;
    /** A shared actor package of the profile, by name. */
    sharedPackage: (name: string) => { pluginId: string; files: readonly ActorProgramSource[] } | undefined;
    /** The current rights of the run's owner; permissions a program gets never exceed them. */
    ownerAccess: (runId: string) => AccessContext;
    /** The server folders of the run's workspace that file permissions may name without full rights. */
    workspaceRoots: (runId: string) => Promise<{ read: readonly string[]; write: readonly string[] }>;
    triggers: Pick<ProgramTriggerOptions, "prepareRun" | "interrupt" | "watch" | "now" | "wake">;
    buildCache?: ProgramBuildCache;
    refreshSlots?: number;
}
type Recognized = { start: JsonValue } | { result: JsonValue } | { message: { name: string; value: JsonValue } };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** What a state-aware program's evaluation returned to the host. */
const outcomeOf = (value: unknown): ProgramOutcome => {
    const statuses: readonly unknown[] = ["waiting", "done", "failed", "blocked"];
    if (!isRecord(value) || !statuses.includes(value.status) || typeof value.consumed !== "boolean" || !Array.isArray(value.needs) || !value.needs.every((entry) => typeof entry === "string")
        || !(value.error === null || typeof value.error === "string"))
        throw new Error("The program returned an invalid evaluation result.");
    return value as unknown as ProgramOutcome;
};
class Slots {
    readonly #waiting: (() => void)[] = [];
    #free: number;
    constructor(count: number) { this.#free = count; }
    async run<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
        signal.throwIfAborted();
        if (this.#free > 0)
            this.#free -= 1;
        else
            await new Promise<void>((resolve, reject) => {
                const turn = () => { signal.removeEventListener("abort", leave); resolve(); };
                const leave = () => { this.#waiting.splice(this.#waiting.indexOf(turn), 1); reject(signal.reason); };
                signal.addEventListener("abort", leave, { once: true });
                this.#waiting.push(turn);
            });
        try {
            return await work();
        }
        finally {
            const next = this.#waiting.shift();
            if (next)
                next();
            else
                this.#free += 1;
        }
    }
}
export class ActorProgramRuntime implements ActorProgramsService, ActorProgramExecutor {
    readonly #options: ActorProgramRuntimeOptions;
    readonly #refreshSlots: Slots;
    readonly #queues = new Map<string, Promise<void>>();
    readonly #active = new Map<string, {
        runId: string;
        actorId: string;
        controller: AbortController;
        completed: Promise<unknown>;
    }>();
    readonly #installing = new Set<string>();
    readonly #creating = new Set<string>();
    readonly #staged = new Set<string>();
    readonly #removing = new Set<string>();
    readonly #knownRuns = new Set<string>();
    readonly #recovered = new Set<string>();
    readonly #packageLocks = new Map<string, Promise<void>>();
    readonly #identities = new Map<string, string>();
    readonly #parameters = new Map<string, Promise<ScriptParameters>>();
    readonly #epochs = new Map<string, number>();
    readonly #stopping = new Set<string>();
    readonly #namedApps: NamedAppSource[] = [];
    readonly triggers: ProgramTriggers;
    #shuttingDown = false;
    constructor(options: ActorProgramRuntimeOptions) {
        this.#options = options;
        this.#refreshSlots = new Slots(options.refreshSlots ?? Math.min(4, Math.max(1, availableParallelism() - 1)));
        this.triggers = new ProgramTriggers({ ...options.triggers, runtime: options.runtime, programsOf: (view) => this.programsOf(view),
            sandboxFor: async (runId, program) => Boolean(options.isolatedProcessContextFor && (await options.isolatedProcessContextFor(runId, [program.directory], [])).sandbox) });
    }
    runtime(): Orchestration { return this.#options.runtime(); }
    view(runId: string): RunView { return this.runtime().view(runId); }
    ownerId(runId: string): string { return this.runtime().select(runId, (state) => state.ownerId); }
    operatorContext(runId: string, label = "operation"): CommandContext { return { actorId: this.ownerId(runId), commandId: `actor-program:${label}:${randomUUID()}` }; }
    programsOf(view: Pick<RunView, "pluginStates" | "actors">, actorId?: string): ActorProgramDefinition[] {
        return view.pluginStates.flatMap((entry) => {
            if (entry.pluginId !== ACTOR_PROGRAMS_STATE_ID || entry.scope.kind !== "actor" || actorId !== undefined && entry.scope.actorId !== actorId)
                return [];
            const state = entry.state as unknown as ActorProgramState;
            const programActorId = entry.scope.actorId;
            const actor = view.actors.find((candidate) => candidate.id === programActorId);
            return state.program && actor && actor.kind !== "human" && actor.lifecycle.kind !== "stopped" ? [state.program] : [];
        });
    }
    programs(runId: string, view?: RunView): ActorProgramDefinition[] {
        if (!this.runtime().hasRun(runId))
            return [];
        return view ? this.programsOf(view) : this.runtime().select(runId, (state) => this.programsOf({
            pluginStates: [...state.pluginStates.values()].filter((entry) => entry.pluginId === ACTOR_PROGRAMS_STATE_ID),
            actors: [...state.actors.values()],
        }));
    }
    triggerProgress(runId: string, actorId: string, view?: RunView): ActorTriggerProgress { return this.triggers.progress(runId, actorId, view); }
    actor(runId: string, actorId: string, view = this.view(runId)): ExecutableActor {
        const actor = view.actors.find((candidate) => candidate.id === actorId);
        if (!actor || actor.kind === "human" || actor.lifecycle.kind === "stopped")
            throw new Error("The actor is not active.");
        if (this.#removing.has(`${runId}\0${actorId}`))
            throw new Error("The actor package is being removed.");
        return actor;
    }
    resolveActor(runId: string, callerId: string, reference: string): ExecutableActor {
        const view = this.view(runId);
        return reference === "self" ? this.actor(runId, callerId, view) : this.#actorFrom(runId, this.#roomOf(runId, callerId, view), reference, view);
    }
    /** The active actor at this address as an actor in `room` writes it. */
    #actorFrom(runId: string, room: string | null, reference: string, view = this.view(runId)): ExecutableActor {
        const found = actorByHandle(view.actors, reference, room);
        if (!found)
            throw new Error(`Actor ${reference} is unknown.`);
        return this.actor(runId, found.id, view);
    }
    /** The room of an actor; null is the main room. */
    #roomOf(runId: string, actorId: string, view?: RunView): string | null {
        return view ? view.actors.find((candidate) => candidate.id === actorId)?.room ?? null : this.runtime().select(runId, (state) => state.actors.get(actorId)?.room ?? null);
    }
    /** The address of a program's actor as an actor in `room` writes it. */
    #actorAddress(runId: string, program: ActorProgramDefinition, room: string | null, view = this.view(runId)): string {
        const actor = view.actors.find((candidate) => candidate.id === program.actorId);
        return actor ? addressFrom(actor, room) : relativeName(program.actorHandle, room);
    }
    /** The package a caller means: room.name names that room's, a bare name its own room's when that exists, otherwise the main room's. */
    packageKey(runId: string, callerId: string, reference: string): Promise<string> { return this.#packageKey(runId, callerId, reference); }
    async #packageKey(runId: string, callerId: string, reference: string): Promise<string> {
        const wanted = reference.trim().toLowerCase();
        if (!KEY.test(wanted))
            throw new Error(`${reference} is no package name: a lowercase letter, then at most 63 lowercase letters, digits or hyphens, optionally after room. for another room.`);
        const room = this.#roomOf(runId, callerId);
        if (wanted.includes(".") || room === null)
            return wanted;
        const root = await this.workspaceDirectory(runId);
        const programs = this.programs(runId);
        const exists = (key: string) => programs.some((program) => program.name === key) || occupied(path.join(root, key));
        const local = keyOf(room, wanted);
        return exists(local) || !(exists(wanted) || this.#options.sharedPackage(wanted)) ? local : wanted;
    }
    data(runId: string, actorId: string, view?: Pick<RunView, "pluginStates">): ActorDataState {
        const values = view ? view.pluginStates.find((item) => item.pluginId === ACTOR_STATE_ID && item.scope.kind === "actor" && item.scope.actorId === actorId)?.state
            : this.runtime().select(runId, (state) => [...state.pluginStates.values()].find((item) => item.pluginId === ACTOR_STATE_ID && item.scope.kind === "actor" && item.scope.actorId === actorId)?.state);
        const revision = this.runtime().events(runId).filter((event) => (event.type === "plugin.state-replaced" || event.type === "plugin.state-patched") && event.payload.pluginId === ACTOR_STATE_ID && event.payload.scope.kind === "actor" && event.payload.scope.actorId === actorId).at(-1)?.sequence ?? 0;
        return { version: 1, revision, values: (values ?? {}) as Record<string, unknown> };
    }
    #writeProgram(context: CommandContext, runId: string, actorId: string, program: ActorProgramDefinition | null): void {
        this.runtime().replacePluginState(this.operatorContext(runId), runId, { pluginId: ACTOR_PROGRAMS_STATE_ID, scope: { kind: "actor", actorId }, state: jsonValue({ version: 1, program }, "Actor program") });
    }
    /** Which run script installed which package, and the inputs the host queued for programs to recognize. */
    #script(runId: string, view?: RunView): ActorScriptState {
        return view ? scriptStateOf(view.pluginStates.find((entry) => entry.pluginId === ACTOR_SCRIPT_STATE_ID && entry.scope.kind === "run")?.state)
            : this.runtime().select(runId, (state) => scriptStateOf([...state.pluginStates.values()].find((entry) => entry.pluginId === ACTOR_SCRIPT_STATE_ID && entry.scope.kind === "run")?.state));
    }
    /** Keeps only deliveries whose input is still queued or being processed, and `keep`, whose input follows right after this write. */
    #writeScript(runId: string, state: ActorScriptState, keep?: string, view?: RunView): void {
        const live = this.#liveCommands(runId, new Set(state.deliveries.map((delivery) => delivery.actorId)), view);
        const deliveries = state.deliveries.filter((delivery) => delivery.commandId === keep || live.has(delivery.commandId));
        this.runtime().replacePluginState(this.operatorContext(runId, "script"), runId, { pluginId: ACTOR_SCRIPT_STATE_ID, scope: { kind: "run" }, state: jsonValue({ ...state, deliveries }, "Run script state") });
    }
    /** The commands that queued inputs of these actors which are pending or belong to a running turn. */
    #liveCommands(runId: string, actorIds: ReadonlySet<string>, view = this.view(runId)): Set<string> {
        const running = new Set(view.turns.filter((turn) => turn.status === "running").map((turn) => turn.id));
        const sequences = new Set(view.inputs.filter((input) => actorIds.has(input.actorId)
            && (input.lifecycle.kind === "pending" || input.lifecycle.kind === "claimed" && running.has(input.lifecycle.turnId))).map((input) => this.#originalInput(view, input).sequence));
        const commands = new Set<string>();
        if (sequences.size === 0)
            return commands;
        const oldest = Math.min(...sequences);
        for (const event of this.runtime().recentEvents(runId)) {
            if (event.sequence < oldest)
                break;
            if (sequences.has(event.sequence))
                commands.add(event.commandId);
        }
        return commands;
    }
    #commandOf(runId: string, sequence: number): string | undefined {
        for (const event of this.runtime().recentEvents(runId)) {
            if (event.sequence === sequence)
                return event.commandId;
            if (event.sequence < sequence)
                return undefined;
        }
        return undefined;
    }
    async #writeSources(directory: string, files: readonly ActorProgramSource[]): Promise<void> {
        for (const source of files) {
            const file = path.join(directory, safePath(source.path));
            if (source.path.split("/").includes("node_modules"))
                throw new Error("Package sources must not overwrite dependencies.");
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, source.content, { flag: "wx" });
        }
    }
    #originSources(name: string, origin: ActorPackageOrigin): readonly ActorProgramSource[] | undefined {
        if (origin.kind === "script")
            return this.#options.scriptSources(origin.entryId, nameOfKey(name));
        const shared = roomOfKey(name) === null ? this.#options.sharedPackage(name) : undefined;
        return shared?.pluginId === origin.pluginId ? shared.files : undefined;
    }
    /** The identity of the sources the program was built from; a build never changes, so it is read once. */
    #identityOf(program: ActorProgramDefinition): string {
        const known = this.#identities.get(program.directory);
        if (known !== undefined)
            return known;
        const identity = packageIdentity(JSON.parse(readFileSync(path.join(program.directory, "sources.json"), "utf8")) as ActorProgramSource[]);
        this.#identities.set(program.directory, identity);
        return identity;
    }
    /** A package still built from what its origin installed reloads from the origin's current sources; one changed in the run keeps its own. */
    #refresh(runId: string, program: ActorProgramDefinition, signal: AbortSignal): Promise<void> {
        return this.#withPackages(runId, [program.name], () => this.#refreshSlots.run(() => this.#reload(runId, program, signal), signal));
    }
    async #reload(runId: string, program: ActorProgramDefinition, signal: AbortSignal): Promise<void> {
        const state = this.#script(runId);
        const record = state.packages[program.name];
        const files = record && this.#identityOf(program) === record.identity ? this.#originSources(program.name, record.origin) : undefined;
        if (record && files) {
            this.#writeScript(runId, { ...state, packages: { ...state.packages, [program.name]: { ...state.packages[program.name]!, identity: packageIdentity(files) } } });
            const directory = path.join(await this.workspaceDirectory(runId), program.name);
            for (const entry of await readdir(directory))
                if (entry !== "node_modules")
                    await rm(path.join(directory, entry), { recursive: true, force: true });
            await this.#writeSources(directory, files);
        }
        try {
            await this.#activate(this.operatorContext(runId, "refresh"), runId, program.name, { idle: false, signal, targetRoom: targetRoomOf(program) });
        }
        catch (error) {
            throw new Error(`The capability contract of ${program.name} has changed and the reactivation failed: ${errorText(error)}`);
        }
    }
    async #bound<T extends CapabilityContract>(runId: string, actorId: string, revision: string | undefined, signal: AbortSignal, contractOf: (program: ActorProgramDefinition) => T, descriptorsFor: BackendBinding["descriptorsFor"]): Promise<{ program: ActorProgramDefinition; contract: T; descriptors: readonly RunCapabilityDescriptor[] }> {
        const current = () => {
            const program = this.programsOf(this.view(runId), actorId)[0];
            if (!program)
                throw new Error("The actor has no active program.");
            return program;
        };
        const bind = (program: ActorProgramDefinition) => {
            const contract = contractOf(program);
            const descriptors = descriptorsFor(contract.capabilityIds);
            return { program, contract, descriptors, drifted: runCapabilityContractHash(descriptors) !== contract.capabilityContractHash };
        };
        const program = current();
        if (revision !== undefined && program.revision !== revision)
            throw new Error("The actor package was replaced.");
        const bound = bind(program);
        if (!bound.drifted)
            return bound;
        await this.#refresh(runId, program, signal);
        const refreshed = bind(current());
        if (refreshed.drifted)
            throw new Error(`The capability contract of ${program.name} still differs after the reactivation.`);
        return refreshed;
    }
    async #acquire(key: string): Promise<() => void> {
        const previous = this.#packageLocks.get(key) ?? Promise.resolve();
        const released = Promise.withResolvers<void>();
        const held = previous.then(() => released.promise);
        this.#packageLocks.set(key, held);
        await previous;
        return () => {
            released.resolve();
            if (this.#packageLocks.get(key) === held)
                this.#packageLocks.delete(key);
        };
    }
    /** One exclusion per run and package name for creating, activating, installing and ensuring; callers wait instead of failing. */
    async #withPackages<T>(runId: string, names: readonly string[], work: () => Promise<T>): Promise<T> {
        const releases: (() => void)[] = [];
        try {
            for (const name of [...new Set(names)].sort())
                releases.push(await this.#acquire(`${runId}\0${name}`));
            return await work();
        }
        finally {
            for (const release of releases.reverse())
                release();
        }
    }
    async workspaceDirectory(runId: string): Promise<string> { this.#knownRuns.add(runId); return prepareAppWorkspace(path.join(this.#options.directoryFor(runId), "actor-workspace")); }
    templates() { return runModuleTemplates.map(({ id, title, description }) => ({ id, title, description })); }
    async #create<T>(runId: string, name: string, build: (directory: string) => Promise<T>): Promise<{ directory: string; built: T }> {
        this.#assertKey(name);
        const actors = await this.workspaceDirectory(runId);
        const directory = path.join(actors, name);
        const key = `${runId}\0${name}`;
        if (this.#creating.has(key))
            throw new Error(`The package ${name} is being created.`);
        if (occupied(directory))
            throw packageExists(name);
        this.#creating.add(key);
        const staging = path.join(path.dirname(actors), ".staging");
        const staged = path.join(staging, `${name}-${randomUUID()}`);
        this.#staged.add(staged);
        try {
            await mkdir(staging, { recursive: true });
            for (const entry of await readdir(staging))
                if (!this.#staged.has(path.join(staging, entry)))
                    await rm(path.join(staging, entry), { recursive: true, force: true });
            await mkdir(staged);
            const built = await build(staged);
            commitPackage(staged, directory, name);
            return { directory, built };
        }
        finally {
            this.#creating.delete(key);
            this.#staged.delete(staged);
            await rm(staged, { recursive: true, force: true });
        }
    }
    /** A new package always lands in the caller's room. */
    scaffold(runId: string, callerId: string, name: string, templateId: string) {
        this.#assertName(name);
        const key = keyOf(this.#roomOf(runId, callerId), name);
        return this.#withPackages(runId, [key], () => this.#scaffold(runId, key, name, templateId));
    }
    async #scaffold(runId: string, key: string, name: string, templateId: string) {
        const sources = Object.entries(templateFiles(templateById(templateId), name)).map(([file, content]) => ({ path: file, content }));
        const { built: files } = await this.#create(runId, key, async (directory) => {
            await this.#writeSources(directory, sources);
            await prepareAppProject(directory);
            const pkg = await readAppPackage(directory);
            const backend = pkg.backend ? await compileAppBackend({ directory, backend: pkg.backend, runId, executor: this.runtime().nativeTypeScriptExecutor, cache: this.#options.buildCache }) : undefined;
            await installClientSdk(directory, { stateSchema: backend?.contract.state ?? objectSchema, actions: Object.entries(backend?.contract.functions ?? {}).map(([id, fn]) => ({ id, inputSchema: fn.input, resultSchema: fn.output })) });
            return (await projectSourceFiles(directory)).map((file) => file.path);
        });
        return { name, directory: `@actors/${key}`, files };
    }
    importPackage(context: CommandContext, runId: string, name: string, files: readonly ActorProgramSource[], signal?: AbortSignal): Promise<ActivatedActorProgram> {
        return this.#withPackages(runId, [name], () => this.#import(context, runId, name, files, signal));
    }
    async copyPackage(source: { runId: string; actorId: string; name: string }, target: PackagePolicy, signal?: AbortSignal): Promise<ActivatedActorProgram> {
        const key = await this.#packageKey(source.runId, source.actorId, source.name);
        const sourceDirectory = path.join(await this.workspaceDirectory(source.runId), key);
        const files = await this.#withPackages(source.runId, [key], () => projectSourceFiles(sourceDirectory));
        const targetKey = keyOf(target.room?.name ?? null, target.name);
        this.#assertKey(targetKey);
        const placement: ActorPlacement | undefined = target.room && !this.view(target.runId).rooms.some((room) => room.name === target.room!.name)
            ? { kind: "open", ...target.room } : undefined;
        return this.#withPackages(target.runId, [targetKey], async () => {
            this.#assertName(target.name);
            const root = await this.workspaceDirectory(target.runId);
            const directory = path.join(root, targetKey);
            const backup = path.join(path.dirname(root), `.copy-${randomUUID()}`);
            const exists = occupied(directory);
            if (exists) renameSync(directory, backup);
            try {
                await this.#writeSources(directory, files);
                await this.#activate(this.operatorContext(target.runId, "copy"), target.runId, targetKey, { idle: true, signal, policy: target, placement, grantor: { runId: source.runId, actorId: source.actorId } });
                return this.#activated(target.runId, targetKey);
            } catch (error) {
                await rm(directory, { recursive: true, force: true });
                if (exists) renameSync(backup, directory);
                const buildErrors = (error as { errors?: { text: string; location?: { file: string; line: number; column: number } | null }[] }).errors;
                if (Array.isArray(buildErrors))
                    throw checkFailure(`Build of ${target.name}`, buildErrors.map((item) => `${item.location ? `${item.location.file}:${item.location.line}:${item.location.column + 1} ` : ""}${item.text}`), errorText(error));
                throw error;
            } finally {
                await rm(backup, { recursive: true, force: true });
            }
        });
    }
    async #import(context: CommandContext, runId: string, name: string, files: readonly ActorProgramSource[], signal?: AbortSignal, placement?: ActorPlacement): Promise<ActivatedActorProgram> {
        const { directory } = await this.#create(runId, name, (staged) => this.#writeSources(staged, files));
        try {
            await this.#activate(context, runId, name, { idle: true, signal, placement });
            return this.#activated(runId, name);
        }
        catch (error) {
            await rm(directory, { recursive: true, force: true });
            throw error;
        }
    }
    #activated(runId: string, name: string): ActivatedActorProgram {
        const program = this.#program(runId, name);
        return { name, actorId: program.actorId, actorHandle: program.actorHandle, views: program.views.length };
    }
    /** The parameters a run script declares, read from its setup contract before any run changes; one read per package content. */
    scriptParameters(script: Pick<RunScriptSources, "entryId" | "files">, signal?: AbortSignal): Promise<ScriptParameters> {
        const identity = packageIdentity(script.files);
        const known = this.#parameters.get(identity);
        if (known) return known;
        const reading = describeRunScript(script.files, { sandbox: this.#options.isolatedSandbox, ...(signal ? { signal } : {}) }).then((contract) => scriptParametersOf(contract, script.entryId));
        this.#parameters.set(identity, reading);
        reading.catch(() => { if (this.#parameters.get(identity) === reading) this.#parameters.delete(identity); });
        return reading;
    }
    /** Every start opens a room named after the script; its setup and bundled programs live there, shared packages in the main room. */
    async installScript(context: CommandContext, runId: string, script: RunScriptSources, origin: string | null, signal?: AbortSignal): Promise<ActivatedActorProgram> {
        const root = await this.workspaceDirectory(runId);
        const bundled = [script.handle, ...script.programs.map((program) => program.name)];
        const room = freeRoomName(this.view(runId), script.handle, (candidate) => bundled.some((name) => occupied(path.join(root, keyOf(candidate, name)))));
        const keys = [keyOf(room, script.handle), ...script.programs.map((program) => keyOf(room, program.name)), ...script.sharedPrograms];
        return this.#withPackages(runId, keys, () => this.#install(context, runId, script, { kind: "open", name: room, origin }, signal));
    }
    async #install(context: CommandContext, runId: string, script: RunScriptSources, room: ActorPlacement, signal?: AbortSignal): Promise<ActivatedActorProgram> {
        const root = await this.workspaceDirectory(runId);
        const before = this.#script(runId).packages;
        const own: ActorPackageOrigin = { kind: "script", entryId: script.entryId };
        const programs: OriginPackage[] = [
            ...script.programs.map((program) => ({ name: keyOf(room.name, program.name), files: program.files, origin: own })),
            ...script.sharedPrograms.map((name) => {
                const shared = this.#options.sharedPackage(name);
                if (!shared)
                    throw new Error(`The run script ${script.entryId} needs the shared actor package ${name}, which no plugin of this profile provides.`);
                return { name, files: shared.files, origin: { kind: "shared", pluginId: shared.pluginId } as const };
            }),
        ];
        const present = await this.#presentShared(root, programs, before);
        const missing = programs.filter((program) => !present.has(program.name));
        const setup = keyOf(room.name, script.handle);
        const claims = this.#claim(runId, [...missing, { name: setup, files: script.files, origin: own }]);
        const copied: string[] = [];
        try {
            for (const program of missing) {
                signal?.throwIfAborted();
                await this.#create(runId, program.name, (staged) => this.#writeSources(staged, program.files));
                copied.push(program.name);
            }
            return await this.#import(context, runId, setup, script.files, signal, room);
        }
        catch (error) {
            for (const name of copied)
                await rm(path.join(root, name), { recursive: true, force: true });
            try {
                this.#release(runId, claims);
            }
            catch (release) {
                throw new Error(`${errorText(error)} The ownership record could not be removed again (${errorText(release)}); it names no package and the next start replaces it.`);
            }
            throw error;
        }
    }
    /** Ownership is recorded before anything is created, so no package the host installs exists without its origin. */
    #claim(runId: string, packages: readonly OriginPackage[]): readonly Claim[] {
        const state = this.#script(runId);
        const claims = packages.map((entry): Claim => {
            const previous = state.packages[entry.name];
            return { name: entry.name, previous, claimed: { origin: entry.origin, identity: packageIdentity(entry.files), count: previous && sameOrigin(previous.origin, entry.origin) ? previous.count : 0, open: [] } };
        });
        if (claims.length > 0)
            this.#writeScript(runId, { ...state, packages: { ...state.packages, ...Object.fromEntries(claims.map((claim) => [claim.name, claim.claimed])) } });
        return claims;
    }
    /** Compare and swap: a record someone changed since the claim stays as it is. */
    #release(runId: string, claims: readonly Claim[]): void {
        const state = this.#script(runId);
        const released = claims.filter((claim) => isDeepStrictEqual(state.packages[claim.name], claim.claimed));
        if (released.length === 0)
            return;
        const names = new Set(released.map((claim) => claim.name));
        const kept = Object.entries(state.packages).filter(([name]) => !names.has(name));
        const restored = released.flatMap((claim) => claim.previous ? [[claim.name, claim.previous] as const] : []);
        this.#writeScript(runId, { ...state, packages: Object.fromEntries([...kept, ...restored]) });
    }
    /** Whether the host installed this shared package from this plugin and nobody changed it since. */
    #hostShared(record: ActorScriptPackage | undefined, pluginId: string, identity: string): boolean {
        return record !== undefined && sameOrigin(record.origin, { kind: "shared", pluginId }) && record.identity === identity;
    }
    /** The shared packages already in the main room that the start keeps; one under a shared name the host did not install is an error before anything is copied. Bundled programs always land in a fresh room. */
    async #presentShared(root: string, programs: readonly OriginPackage[], packages: Readonly<Record<string, ActorScriptPackage>>): Promise<ReadonlySet<string>> {
        const present = await Promise.all(programs.map(async (program) => {
            const directory = path.join(root, program.name);
            if (program.origin.kind !== "shared" || !occupied(directory))
                return false;
            if (this.#hostShared(packages[program.name], program.origin.pluginId, packageIdentity(await projectSourceFiles(directory))))
                return true;
            throw foreignShared(program.name, program.origin.pluginId, packages[program.name]);
        }));
        return new Set(programs.filter((_, index) => present[index]).map((program) => program.name));
    }
    enqueueStart(context: CommandContext, runId: string, name: string, start: RunScriptStartInput): { count: number } {
        const view = this.view(runId);
        const program = this.#program(runId, name, view);
        const state = this.#script(runId, view);
        const record = state.packages[name];
        if (!record)
            throw new Error(`The package ${name} was not installed by a run script.`);
        const count = record.count + 1;
        const delivery: ActorScriptDelivery = { commandId: context.commandId, actorId: program.actorId, kind: "start", name, count, embedded: start.embedded, startedBy: start.startedBy };
        this.#writeScript(runId, { ...state, packages: { ...state.packages, [name]: { ...record, count } }, deliveries: [...state.deliveries, delivery] }, context.commandId, view);
        try {
            this.runtime().enqueueInput(context, runId, { actorId: program.actorId, content: start.content });
        }
        catch (error) {
            const current = this.#script(runId);
            this.#writeScript(runId, { ...current, packages: { ...current.packages, [name]: { ...current.packages[name]!, count: record.count } },
                deliveries: current.deliveries.filter((entry) => entry.commandId !== context.commandId) });
            throw error;
        }
        return { count };
    }
    #originalInput(view: RunView, input: ActorInput): ActorInput {
        const origin = input.origin;
        if (typeof origin !== "object") return input;
        const turn = view.turns.find((entry) => entry.id === origin.turnId);
        const original = turn && view.inputs.find((entry) => entry.id === turn.inputId);
        if (!original) throw new Error(`The original input of restart continuation ${input.id} is missing.`);
        return this.#originalInput(view, original);
    }
    /** A start or result the host queued for this actor, recognized by its original command; a consumed delivery is not consumed again. */
    #recognize(runId: string, actorId: string, input: { sequence: number; content: string }, restarted = false, view?: RunView): Recognized | undefined {
        const state = this.#script(runId, view);
        const commandId = this.#commandOf(runId, input.sequence);
        const pending = state.deliveries.find((entry) => entry.commandId === commandId && entry.actorId === actorId);
        const before = restarted && !pending ? scriptStateOf(this.runtime().viewAt(runId, input.sequence).pluginStates
            .find((entry) => entry.pluginId === ACTOR_SCRIPT_STATE_ID && entry.scope.kind === "run")?.state) : state;
        const delivery = pending ?? before.deliveries.find((entry) => entry.commandId === commandId && entry.actorId === actorId);
        if (!delivery)
            return undefined;
        const deliveries = state.deliveries.filter((entry) => entry !== delivery);
        if (delivery.kind === "message") {
            if (pending) this.#writeScript(runId, { ...state, deliveries }, undefined, view);
            return { message: { name: delivery.name, value: (JSON.parse(input.content) as { value: JsonValue }).value } };
        }
        if (delivery.kind === "result") {
            if (pending) this.#writeScript(runId, { ...state, deliveries }, undefined, view);
            return { result: JSON.parse(input.content) as JsonValue };
        }
        const record = state.packages[delivery.name];
        const packages = record ? { ...state.packages, [delivery.name]: { ...record, open: [...record.open, { count: delivery.count, startedBy: delivery.startedBy }].slice(-MAX_OPEN_STARTS) } } : state.packages;
        if (pending) this.#writeScript(runId, { ...state, packages, deliveries }, undefined, view);
        const { parameters, options } = JSON.parse(input.content) as { parameters: Record<string, JsonValue>; options: Record<string, JsonValue> };
        return { start: { parameters, options, primaryActorId: this.runtime().viewAt(runId, input.sequence).primaryActorId, embedded: delivery.embedded, startedBy: delivery.startedBy, count: delivery.count, room: roomOfKey(delivery.name) } };
    }
    /** The trigger occurrence the host accepted for this input, recognized by the command that queued it. */
    #triggerOf(runId: string, actorId: string, sequence: number, view = this.view(runId)) {
        const accepted = acceptedTriggerOf(view, actorId);
        if (!accepted || accepted.commandId !== this.#commandOf(runId, sequence))
            return undefined;
        const { reason, key, scheduledAt, timeZone } = accepted;
        return { reason, key, scheduledAt, timeZone };
    }
    /** Checked before the state commits: every finish ends a different open start of this package. */
    #finishesOf(runId: string, program: ActorProgramDefinition, value: unknown): readonly ScriptFinish[] {
        const finishes = finishesOf(value);
        const open = new Set(this.#script(runId).packages[program.name]?.open.map((entry) => entry.count) ?? []);
        for (const [index, finish] of finishes.entries()) {
            if (!open.has(finish.start) || finishes.findIndex((other) => other.start === finish.start) !== index)
                throw new Error(`finish: start ${finish.start} of @${program.actorHandle} is not open; it was finished already, never reached the program, or is older than the last ${MAX_OPEN_STARTS} open starts.`);
        }
        return finishes;
    }
    #deliverResults(request: TurnRequest<"script">, program: ActorProgramDefinition, finishes: readonly ScriptFinish[]): void {
        if (finishes.length === 0)
            return;
        const state = this.#script(request.runId);
        const record = state.packages[program.name]!;
        const finished = new Set(finishes.map((finish) => finish.start));
        const starters = new Map(record.open.map((entry) => [entry.count, entry.startedBy]));
        this.#writeScript(request.runId, { ...state, packages: { ...state.packages, [program.name]: { ...record, open: record.open.filter((entry) => !finished.has(entry.count)) } } });
        for (const finish of finishes)
            this.#deliverResult(request, program, finish, starters.get(finish.start)!);
    }
    /** The owner reads the summary in the chat, an LLM gets a short message, a TypeScript actor a result it recognizes. */
    #deliverResult(request: TurnRequest<"script">, program: ActorProgramDefinition, finish: ScriptFinish, startedBy: string): void {
        const view = this.view(request.runId);
        const starter = view.actors.find((actor) => actor.id === startedBy);
        if (!starter || starter.kind === "human") {
            request.emit({ kind: "runtime", text: finish.summary ?? `Start ${finish.start} finished.` });
            return;
        }
        const commandId = `run-script-result:${request.turnId}:${program.name}:${finish.start}`;
        try {
            if (starter.kind === "script") {
                const state = this.#script(request.runId, view);
                this.#writeScript(request.runId, { ...state, deliveries: [...state.deliveries, { commandId, actorId: starter.id, kind: "result" }] }, commandId, view);
            }
            this.runtime().enqueueInput({ actorId: this.ownerId(request.runId), commandId }, request.runId, {
                actorId: starter.id, presentation: "background",
                content: starter.kind === "agent" ? agentResultText(this.#actorAddress(request.runId, program, starter.room, view), finish) : scriptResultContent(this.#actorAddress(request.runId, program, starter.room, view), finish),
            });
        }
        catch (error) {
            request.emit({ kind: "runtime", isError: true, text: `The result of start ${finish.start} did not reach @${addressOf(starter)}: ${errorText(error)}` });
        }
    }
    isScriptActor(runId: string, actorId: string): boolean {
        return this.runtime().select(runId, (state) => {
            const actor = state.actors.get(actorId);
            if (!actor || actor.kind !== "script")
                return false;
            const script = [...state.pluginStates.values()].find((entry) => entry.pluginId === ACTOR_SCRIPT_STATE_ID && entry.scope.kind === "run");
            return Object.hasOwn(scriptStateOf(script?.state).packages, addressOf(actor));
        });
    }
    programOf(runId: string, actorId: string): ActorProgramIdentity | undefined {
        if (!this.runtime().hasRun(runId))
            return undefined;
        return this.runtime().select(runId, (state) => {
            const entry = [...state.pluginStates.values()].find((entry) => entry.pluginId === ACTOR_PROGRAMS_STATE_ID && entry.scope.kind === "actor" && entry.scope.actorId === actorId);
            const actor = state.actors.get(actorId);
            const program = entry ? (entry.state as unknown as ActorProgramState).program : undefined;
            if (!program || !actor || actor.kind === "human" || actor.lifecycle.kind === "stopped")
                return undefined;
            const script = [...state.pluginStates.values()].find((entry) => entry.pluginId === ACTOR_SCRIPT_STATE_ID && entry.scope.kind === "run");
            const record = scriptStateOf(script?.state).packages[program.name];
            const origin = record && this.#identityOf(program) === record.identity ? record.origin : { kind: "run" as const, installedBy: program.installedBy };
            return { name: program.name, actorId, revision: program.revision, origin };
        });
    }
    addNamedApps(source: NamedAppSource): void { this.#namedApps.push(source); }
    namedAppSources(): readonly NamedAppSource[] { return this.#namedApps; }
    resolveView(runId: string, reference: string, callerId?: string): ActorViewReference {
        const snapshot = this.view(runId);
        const room = callerId === undefined ? null : this.#roomOf(runId, callerId, snapshot);
        const { program, view } = resolveActorView(this.programsOf(snapshot), reference, room);
        return { reference: `${relativeName(program.name, room)}/${view.key}`, elementId: view.id, visible: view.visible };
    }
    /** Makes a package active once, whatever state it is in; under a shared name only the package the host installed from that plugin, unchanged. */
    /** A shared package lives in the main room, whichever room ensures it; handle is the address from the caller's room. */
    async ensure(context: CommandContext, runId: string, name: string, signal?: AbortSignal): Promise<{ actorId: string; handle: string; status: "active" | "restarted" | "activated" | "installed" }> {
        const key = await this.#packageKey(runId, context.actorId, name);
        return this.#withPackages(runId, [key], () => this.#ensure(context, runId, key, signal));
    }
    async #ensure(context: CommandContext, runId: string, name: string, signal?: AbortSignal) {
        const outcome = (status: "active" | "restarted" | "activated" | "installed", view = this.view(runId)) => {
            const program = this.#program(runId, name, view);
            return { actorId: program.actorId, handle: this.#actorAddress(runId, program, this.#roomOf(runId, context.actorId, view), view), status };
        };
        const view = this.view(runId);
        const shared = roomOfKey(name) === null ? this.#options.sharedPackage(name) : undefined;
        const record = this.#script(runId, view).packages[name];
        const assertShared = (identity: () => string): void => {
            if (shared && !this.#hostShared(record, shared.pluginId, identity()))
                throw foreignShared(name, shared.pluginId, record);
        };
        const active = this.programsOf(view).find((program) => program.name === name);
        if (active) {
            assertShared(() => this.#identityOf(active));
            return outcome("active", view);
        }
        const stopped = view.pluginStates.flatMap((entry) => {
            const program = entry.pluginId === ACTOR_PROGRAMS_STATE_ID && entry.scope.kind === "actor" ? (entry.state as unknown as ActorProgramState).program : null;
            const actor = program?.name === name ? view.actors.find((candidate) => candidate.id === program.actorId) : undefined;
            return program && actor && actor.kind !== "human" && actor.lifecycle.kind === "stopped" ? [{ program, actor }] : [];
        })[0];
        if (stopped) {
            assertShared(() => this.#identityOf(stopped.program));
            this.runtime().restartActor(context, runId, stopped.actor.id, "Actor program ensured");
            return outcome("restarted");
        }
        const root = await this.workspaceDirectory(runId);
        if (occupied(path.join(root, name))) {
            const identity = packageIdentity(await projectSourceFiles(path.join(root, name)));
            assertShared(() => identity);
            await this.#activate(context, runId, name, { idle: true, signal });
            return outcome("activated");
        }
        if (!shared)
            throw new Error(`The package ${name} is neither in this run nor a shared actor package of this profile.`);
        const claims = this.#claim(runId, [{ name, files: shared.files, origin: { kind: "shared", pluginId: shared.pluginId } }]);
        try {
            await this.#import(context, runId, name, shared.files, signal);
        }
        catch (error) {
            this.#release(runId, claims);
            throw error;
        }
        return outcome("installed");
    }
    /** Declared tool targets resolve from `targetRoom`, by default the caller's room. */
    async check(runId: string, name: string, callerId: string, signal?: AbortSignal, reference?: string, targetRoom: string | null = this.#roomOf(runId, callerId), policy?: PackagePolicy, grantor: Grantor = { runId, actorId: callerId }): Promise<CompiledProgram> {
        this.#assertKey(name);
        const directory = path.join(await this.workspaceDirectory(runId), name);
        if ((await lstat(directory)).isSymbolicLink())
            throw new Error("Actor packages must not be symlinks.");
        await prepareAppProject(directory);
        const pkg = await readAppPackage(directory);
        const view = this.view(runId);
        const previous = this.programsOf(view).find((program) => program.name === name);
        const owner = reference ? reference === "self" ? this.actor(runId, callerId, view) : this.#actorFrom(runId, this.#roomOf(runId, callerId, view), reference, view)
            : previous ? this.actor(runId, previous.actorId, view) : !pkg.backend ? this.actor(runId, callerId, view) : undefined;
        if (previous && owner?.id !== previous.actorId)
            throw new Error("An activated package cannot move to another actor.");
        const caller = view.actors.find((candidate) => candidate.id === callerId);
        if (!caller)
            throw new Error("Calling actor is missing.");
        const provisional: ExecutableActor = owner ?? {
            id: "pending", handle: nameOfKey(name), room: roomOfKey(name), displayName: pkg.title, kind: "script", grants: policy ? [...policy.grants] : inheritedGrants(caller),
            createdAt: new Date().toISOString(), createdBy: callerId, description: actorDescriptionOf(pkg.description) ?? null, execution: { driver: { kind: "script", config: {} }, workspacePath: null, turnTimeoutMs: null }, lifecycle: { kind: "idle", since: new Date().toISOString() }, usage: emptyUsage(), toolNames: null, openedToolNames: [],
        };
        const available = (await this.#options.agentToolsFor(runId, provisional.id, owner ? undefined : provisional)).map(descriptor);
        for (const operation of this.#options.operations.list())
            if (operation.operator !== "unavailable" && !available.some((entry) => entry.id === operation.id))
                available.push(operation);
        await installServerSdk(directory, available);
        const isolated = policy?.isolated ?? previous?.isolated;
        const backend = pkg.backend ? await compileAppBackend({ directory, backend: pkg.backend, runId, executor: this.runtime().nativeTypeScriptExecutor, signal, cache: this.#options.buildCache, ...(isolated ? { isolated: true } : {}) }) : undefined;
        const contract: AppContract = backend?.contract ?? { state: objectSchema, functions: {} };
        const stateAware = contract.program === true;
        for (const [id, fn] of Object.entries(contract.functions)) {
            if (Boolean(fn.message) !== stateAware)
                throw new Error(stateAware ? `${id} is a function of a state-aware program; declare it under messages.` : `${id} is a message, which only defineProgram declares.`);
            if (fn.message && fn.capabilities?.length)
                throw new Error(`The message ${id} runs no code and declares no capabilities; declare them in defineProgram's capabilities.`);
        }
        const declared = [...new Set([...contract.input?.capabilities ?? [], ...Object.values(contract.functions).flatMap((fn) => fn.capabilities ?? [])])];
        const breaking = isolated ? declared.filter((id) => isolationBreaking.has(id)) : [];
        if (breaking.length)
            throw new Error(`An isolated package may not declare ${breaking.join(", ")}.`);
        if (pkg.triggers && !contract.input)
            throw new Error("Triggers deliver inputs: declare input in the contract and an onInput handler.");
        const permissions = pkg.permissions ? await grantedPermissions(pkg.permissions, await this.#grantor(grantor)) : {};
        const ungranted = ungrantedHelpers(declared, permissions);
        if (ungranted.length)
            throw new Error(`${ungranted.join("; ")}.`);
        const triggers = pkg.triggers ? normalizeTriggers({ ...pkg.triggers, ...pkg.triggers.fileChange ? { fileChange: { folders: await watchedFolders(pkg.triggers.fileChange.folders, permissions) } } : {} }) : undefined;
        if (contract.input && owner?.kind === "agent")
            throw new Error("An LLM actor processes inputs with its agent driver; onInput and defineProgram are only allowed for TypeScript actors.");
        if (contract.state.type !== "object")
            throw new Error("Actor state must be an object schema.");
        const state = owner ? this.data(runId, owner.id).values : {};
        checked(contract.state, state, "Actor state");
        const actorId = owner?.id ?? "pending";
        const actorHandle = owner ? addressOf(owner) : name;
        const targetsView = this.view(runId);
        const functions: ActorFunctionDefinition[] = Object.entries(contract.functions).map(([id, fn]) => {
            if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(id))
                throw new Error(`Invalid function name ${id}.`);
            if (fn.tool && !/^[a-z][a-z0-9_]{0,63}$/.test(fn.tool.name))
                throw new Error(`Invalid tool name ${fn.tool.name}.`);
            const capabilities = fn.capabilities ?? [];
            const selected = capabilities.map((name) => {
                const entry = available.find((item) => item.id === name);
                if (!entry)
                    throw new Error(`Capability ${name} is not available.`);
                return entry;
            });
            return { id, label: fn.label, description: fn.description ?? fn.label, inputSchema: fn.input, resultSchema: fn.output, capabilityIds: capabilities, capabilityContractHash: runCapabilityContractHash(selected), confirmation: fn.confirmation ?? null,
                ...(fn.message ? { message: true as const } : {}), ...(fn.tool ? { tool: { name: fn.tool.name, targets: fn.tool.targets ? fn.tool.targets.map((target) => target === "self" ? actorId : this.#actorFrom(runId, targetRoom, target, targetsView).id) : null, card: fn.tool.card ?? true } } : {}) };
        });
        const inputCapabilities = contract.input?.capabilities ?? [];
        const inputDescriptors = inputCapabilities.map((id) => {
            const found = available.find((entry) => entry.id === id);
            if (!found)
                throw new Error(`Input capability ${id} is not available.`);
            return found;
        });
        await installClientSdk(directory, { stateSchema: contract.state, actions: functions.map((fn) => ({ id: fn.id, inputSchema: fn.inputSchema, resultSchema: fn.resultSchema })) });
        const hasServerFiles = pkg.backend || (await projectSourceFiles(directory)).some((file) => /^tests\/.*\.tsx?$/.test(file.path));
        const serverErrors = hasServerFiles ? await typecheckServerProjectAsync(directory, pkg.backend, { cache: this.#options.buildCache, signal }) : [];
        if (serverErrors.length)
            throw checkFailure(`Typecheck of ${name}`, serverErrors, `The typecheck of ${name} failed without a message.`);
        const clients: CompiledProgram["clients"] = [];
        const views: ActorProgramDefinition["views"] = [];
        for (const view of pkg.views ?? []) {
            const client = await compileClientProjectAsync({ directory, entryPoint: view.client, stateSchema: contract.state, actions: functions.map((fn) => ({ id: fn.id, inputSchema: fn.inputSchema, resultSchema: fn.resultSchema })) }, { cache: this.#options.buildCache, signal });
            if (!client.valid)
                throw checkFailure(`Client build of ${view.client}`,
                    client.diagnostics.filter((item) => item.category === "error").map((item) =>
                        `${item.fileName ?? view.client}${item.start ? `:${item.start.line}:${item.start.column}` : ""} ${item.message.replace(/\s*\n\s*/g, " ")}`),
                    `The client build of ${view.client} failed without a message.`);
            const styles = view.styles ? await inside(directory, view.styles) : "";
            if (/@import\b|url\s*\(\s*["']?\s*(?:https?:|\/\/)/i.test(styles))
                throw new Error("View CSS must not load external resources.");
            const clientFile = `view-${view.id}.mjs`;
            clients.push({ file: clientFile, javaScript: client.javaScript });
            views.push({ id: `${name}--${view.id}`, key: view.id, title: view.title ?? pkg.title, visible: previous?.views.find((item) => item.key === view.id)?.visible ?? true,
                html: `<!doctype html><html class="${FRAME_DOCUMENT_CLASS}"><head><meta charset="utf-8"></head><body class="${FRAME_BODY_CLASS}"><div id="root" class="${FRAME_ROOT_CLASS}"></div></body></html>`, styles, clientFile });
        }
        const viewSources = [...new Set((pkg.views ?? []).map((view) => path.dirname(path.resolve(directory, view.client))))];
        const frameStyles = viewSources.length > 0 ? await buildTailwind(viewSources) : "";
        const files = await projectSourceFiles(directory);
        const revision = canonicalHash({ files, backend: backend?.javaScript ?? null, clients });
        const definition: ActorProgramDefinition = { name, title: pkg.title, description: pkg.description ?? "", actorId, actorHandle, revision, installedBy: previous?.installedBy ?? callerId, targetRoom,
            directory: path.join(this.#options.directoryFor(runId), "actor-builds", name, revision), sourceDirectory: directory,
            ...(backend ? { backendFile: "server.mjs" } : {}), ...(isolated ? { isolated: true } : {}), ...(policy || previous?.capabilitiesAsActor ? { capabilitiesAsActor: true } : {}),
            ...(stateAware ? { stateAware: true as const } : {}), ...(triggers ? { triggers } : {}), ...(Object.keys(permissions).length ? { permissions } : {}), stateSchema: contract.state, stylesFile: "frame.css", functions, views,
            ...(contract.input ? { input: { capabilityIds: inputCapabilities, capabilityContractHash: runCapabilityContractHash(inputDescriptors) } } : {}) };
        return { directory, files, definition, clients, frameStyles, createActor: !owner, ...(backend ? { backendJavaScript: backend.javaScript } : {}) };
    }
    async #grantor({ runId, actorId }: Grantor) {
        const actor = this.runtime().select(runId, (state) => state.actors.get(actorId));
        if (!actor)
            throw new Error("The actor granting the permissions is missing.");
        return { actor, access: this.#options.ownerAccess(runId), roots: () => this.#options.workspaceRoots(runId) };
    }
    /** The check of the background diagnostics: targets resolve from the room an active package was activated from, for a new package from its own room; the recipient only lends its identity to a package nobody activated yet. */
    diagnose(runId: string, name: string, recipientId: string, signal?: AbortSignal): Promise<CompiledProgram> {
        return this.check(runId, name, recipientId, signal, undefined, this.diagnosisContext(runId, name).targetRoom);
    }
    /** What a background check depends on besides the sources and the recipient; a change makes its kept result stale. */
    diagnosisContext(runId: string, name: string): { actorId: string | null; targetRoom: string | null } {
        const active = this.programs(runId).find((program) => program.name === name);
        return { actorId: active?.actorId ?? null, targetRoom: active ? targetRoomOf(active) : roomOfKey(name) };
    }
    /** Names in input and result are relative to the caller's room. */
    async activate(context: CommandContext, runId: string, name: string, signal?: AbortSignal, reference?: string) {
        const key = await this.#packageKey(runId, context.actorId, name);
        const activated = await this.#withPackages(runId, [key], () => this.#activate(context, runId, key, { idle: true, signal, reference }));
        const view = this.view(runId);
        const room = this.#roomOf(runId, context.actorId, view);
        return { name: relativeName(key, room), actor: `@${this.#actorAddress(runId, this.#program(runId, key, view), room, view)}`, views: activated.views, active: true as const };
    }
    async #activate(context: CommandContext, runId: string, name: string, activation: Activation) {
        const { idle, signal, reference, placement } = activation;
        const key = `${runId}\0${name}`;
        if (this.#installing.has(key))
            throw new Error(`Package ${name} is already being activated.`);
        const epoch = this.invocationPermit(runId);
        this.#installing.add(key);
        const original = this.programs(runId).find((item) => item.name === name);
        let compiled: CompiledProgram | undefined;
        let published = false;
        try {
            compiled = await this.check(runId, name, context.actorId, signal, reference, activation.targetRoom, activation.policy, activation.grantor);
            const definition = compiled.definition;
            const tests = compiled.files.filter((file) => /^tests\/.*\.test\.tsx?$/.test(file.path));
            if (tests.length) {
                const directory = await realpath(compiled.directory);
                if (definition.isolated && !this.#options.isolatedProcessContextFor)
                    throw new Error("Isolated actor tests are not configured.");
                const processContext = definition.isolated
                    ? await this.#options.isolatedProcessContextFor!(runId, [directory], [await realpath(path.join(directory, "node_modules"))])
                    : await this.#options.serverProcessContextFor(runId);
                const report = await createTestReport(compiled.directory);
                let stderr = "";
                const launch = await sandboxedLaunch(processContext, { command: await realpath(process.execPath), args: ["--import", "tsx", "--test", testReporterArgument, ...tests.map((file) => file.path)] });
                const result = await runManagedProcess({ command: launch.command, args: [...launch.args], cwd: directory,
                    env: processContext.env, uid: processContext.uid, gid: processContext.gid, label: `Tests ${name}`, signal, timeoutMs: 60000,
                    onStdout: (chunk) => report.stdout(chunk.toString()), onStderr: (chunk) => { stderr = (stderr + chunk.toString()).slice(-12000); } });
                if (result.code !== 0 || result.timedOut)
                    throw new Error(report.report(name, { code: result.code, timedOut: result.timedOut, stderr }));
            }
            if (canonicalHash(compiled.files) !== canonicalHash(await projectSourceFiles(compiled.directory)))
                throw new Error("Package files were changed during the check; activate again.");
            if (epoch !== this.invocationPermit(runId))
                throw new Error("The run was stopped during the activation.");
            const checkedView = this.view(runId);
            const checkedPrograms = this.programsOf(checkedView);
            if (checkedPrograms.find((item) => item.name === name)?.revision !== original?.revision)
                throw new Error("The package was changed in the meantime.");
            if (idle)
                this.#assertIdle(runId, definition.actorId);
            this.#assertToolNames(runId, definition, "is already taken", checkedView);
            const occupied = checkedPrograms.find((program) => program.actorId === definition.actorId && program.name !== name);
            if (occupied)
                throw new Error(`Actor @${definition.actorHandle} already owns the package ${occupied.name}. Add functions or views there.`);
            await mkdir(definition.directory, { recursive: true });
            for (const source of compiled.files) {
                const file = path.join(definition.directory, safePath(source.path));
                await mkdir(path.dirname(file), { recursive: true });
                await writeFile(file, source.content);
            }
            await prepareAppProject(definition.directory);
            if (compiled.backendJavaScript !== undefined)
                await writeFile(path.join(definition.directory, "server.mjs"), compiled.backendJavaScript);
            for (const client of compiled.clients)
                await writeFile(path.join(definition.directory, client.file), client.javaScript);
            await writeFile(path.join(definition.directory, definition.stylesFile), compiled.frameStyles);
            await writeFile(path.join(definition.directory, "sources.json"), JSON.stringify(compiled.files));
            await syncWorkspaceOwnership(definition.directory, await this.#options.serverProcessContextFor(runId));
            signal?.throwIfAborted();
            if (epoch !== this.invocationPermit(runId))
                throw new Error("The run was stopped during the activation.");
            const publishView = this.view(runId);
            const publishPrograms = this.programsOf(publishView);
            if (publishPrograms.find((item) => item.name === name)?.revision !== original?.revision)
                throw new Error("The package was changed in the meantime.");
            if (!compiled.createActor) {
                this.actor(runId, definition.actorId, publishView);
                if (idle)
                    this.#assertIdle(runId, definition.actorId);
                checked(definition.stateSchema, this.data(runId, definition.actorId, publishView).values, "Actor state");
                if (publishPrograms.some((item) => item.actorId === definition.actorId && item.name !== name))
                    throw new Error("The actor now owns another package.");
            }
            this.#assertToolNames(runId, definition, "was taken in the meantime", publishView);
            jsonValue({ version: 1, program: definition }, "Actor program");
            if (compiled.createActor) {
                const actors = publishView.actors;
                const caller = actors.find((actor) => actor.id === context.actorId)!;
                const holder = actors.find((actor) => addressOf(actor) === name);
                if (holder?.kind === "script" && holder.lifecycle.kind === "stopped") {
                    checked(definition.stateSchema, this.data(runId, holder.id, publishView).values, "Actor state");
                    this.runtime().restartActor(context, runId, holder.id, "Actor package activated again");
                }
                else if (holder)
                    throw new Error(`Handle @${name} already belongs to the ${holder.kind !== "human" && holder.lifecycle.kind === "stopped" ? "stopped" : "active"} actor ${holder.displayName}; only a stopped TypeScript actor is restarted on activation. Choose another package name.`);
                else
                    this.runtime().createScriptActor(context, runId, { handle: nameOfKey(name), displayName: definition.title, description: actorDescriptionOf(definition.description), grants: activation.policy ? [...activation.policy.grants] : inheritedGrants(caller), toolNames: null,
                        room: placement ?? { kind: "existing", name: roomOfKey(name) } });
                const createdView = this.view(runId);
                const created = actorByHandle(createdView.actors, name);
                if (!created)
                    throw new Error(`The actor of the package ${name} is missing after its creation.`);
                const actor = this.actor(runId, created.id, createdView);
                definition.actorId = actor.id;
                definition.actorHandle = addressOf(actor);
                for (const fn of definition.functions)
                    if (fn.tool?.targets)
                        fn.tool.targets = fn.tool.targets.map((target) => target === "pending" ? actor.id : target);
            }
            signal?.throwIfAborted();
            this.#writeProgram(context, runId, definition.actorId, definition);
            published = true;
            if (original && original.revision !== definition.revision)
                await this.runtime().nativeTypeScriptExecutor.stopInstance(runId, this.#instance(original));
            return { name, actor: `@${definition.actorHandle}`, views: definition.views.length, active: true as const };
        }
        finally {
            this.#installing.delete(key);
            if (!published && compiled && compiled.definition.revision !== original?.revision)
                await rm(compiled.definition.directory, { recursive: true, force: true });
        }
    }
    /** A tool name is never one of the host's and stays unique per receiving actor: another package may publish it only for actors this one never reaches. */
    #assertToolNames(runId: string, definition: ActorProgramDefinition, taken: string, view = this.view(runId)): void {
        const actors = view.actors;
        const roomOfActor = (actorId: string) => actorId === "pending" ? roomOfKey(definition.name) : actors.find((actor) => actor.id === actorId)?.room ?? null;
        const reserved = new Set(this.#options.reservedToolNames());
        const published = this.programsOf(view).filter((program) => program.name !== definition.name).flatMap((program) =>
            program.functions.flatMap((fn) => fn.tool ? [{ name: fn.tool.name, program: program.name, reach: { room: roomOfKey(program.name), targets: fn.tool.targets } }] : []));
        const own = definition.functions.flatMap((fn) => fn.tool ? [fn.tool] : []);
        for (const [index, tool] of own.entries()) {
            if (reserved.has(tool.name) || own.findIndex((other) => other.name === tool.name) !== index)
                throw new Error(`Tool name ${tool.name} ${taken}.`);
            const reach = { room: roomOfKey(definition.name), targets: tool.targets };
            const clash = published.find((other) => other.name === tool.name && reachSameActor(reach, other.reach, roomOfActor));
            if (clash)
                throw new Error(`Tool name ${tool.name} ${taken}: the package ${clash.program} publishes it for an actor this tool reaches too.`);
        }
    }
    /** The active program of a package name as the caller's room writes it. */
    async activeProgram(runId: string, callerId: string, name: string): Promise<ActorProgramDefinition> {
        return this.#program(runId, await this.#packageKey(runId, callerId, name));
    }
    /** Names, actors and view references as the caller's room writes them. */
    list(runId: string, callerId: string) {
        const view = this.view(runId);
        const room = this.#roomOf(runId, callerId, view);
        return this.programsOf(view).map((program) => {
            const name = relativeName(program.name, room);
            return { name, actor: `@${this.#actorAddress(runId, program, room, view)}`, functions: program.functions.map((fn) => fn.id), views: program.views.map((view) => ({ name: view.key, ref: `${name}/${view.key}`, title: view.title, visible: view.visible })),
                ...program.triggers ? { triggers: program.triggers } : {}, ...program.permissions ? { permissions: program.permissions } : {} };
        });
    }
    async remove(context: CommandContext, runId: string, name: string) {
        const packageName = this.#program(runId, await this.#packageKey(runId, context.actorId, name)).name;
        return this.#withPackages(runId, [packageName], () => this.#remove(context, runId, packageName, name));
    }
    async #remove(context: CommandContext, runId: string, packageName: string, name: string) {
        const view = this.view(runId);
        const program = this.#program(runId, packageName, view);
        this.#assertIdle(runId, program.actorId);
        if (this.#installing.has(`${runId}\0${packageName}`))
            throw new Error("The package is being activated.");
        const actor = this.actor(runId, program.actorId, view);
        const key = `${runId}\0${program.actorId}`;
        this.#removing.add(key);
        try {
            await this.stopActor(runId, program.actorId);
            this.#writeProgram(context, runId, program.actorId, null);
            if (actor.kind === "script")
                this.runtime().stopActor(context, runId, program.actorId, "Actor package removed");
            await rm(program.directory, { recursive: true, force: true });
        }
        finally {
            this.#removing.delete(key);
        }
        return { removed: name };
    }
    setVisibility(context: CommandContext, runId: string, reference: string, visible: boolean) {
        const snapshot = this.view(runId);
        const room = this.#roomOf(runId, context.actorId, snapshot);
        const { program, view } = resolveActorView(this.programsOf(snapshot), reference, room);
        this.#writeProgram(context, runId, program.actorId, { ...program, views: program.views.map((item) => item.id === view.id ? { ...item, visible } : item) });
        return { view: `${relativeName(program.name, room)}/${view.key}`, visible };
    }
    apps(runId: string, actorId?: string): ActorViewListing[] {
        if (!this.runtime().hasRun(runId))
            return [];
        return this.runtime().select(runId, (state) => {
            const view = { pluginStates: [...state.pluginStates.values()], actors: [...state.actors.values()] };
            const programs = this.programsOf(view, actorId);
            const invocations = this.#invocations(runId, view).invocations;
            return programs.flatMap((program) => {
                const state = this.data(runId, program.actorId, view);
                const calls = invocations.filter((invocation) => invocation.actorId === program.actorId && invocation.revision === program.revision);
                return program.views.map((view) => ({ id: view.id, actorId: program.actorId, actorHandle: program.actorHandle, title: view.title, description: program.description, revision: program.revision,
                    actions: program.functions.map(({ id, label, description, confirmation }) => ({ id, label, description, confirmation })), visible: view.visible, state, invocations: calls }));
            });
        });
    }
    runLocalTools(runId: string) {
        if (!this.runtime().hasRun(runId))
            return [];
        return this.runtime().select(runId, (state) => {
            const view = { pluginStates: [...state.pluginStates.values()], actors: [...state.actors.values()] };
            return this.programsOf(view).flatMap((program) => program.functions.flatMap((fn) => fn.tool ? [{ moduleId: program.name, name: fn.tool.name, description: fn.description, card: fn.tool.card, actorId: program.actorId, actorHandle: program.actorHandle, functionId: fn.id, revision: program.revision, sourceHash: program.revision, installedBy: program.installedBy,
                    parameters: Object.entries((fn.inputSchema as {
                        properties?: Record<string, {
                            type?: string;
                            description?: string;
                        }>;
                    }).properties ?? {}).map(([name, schema]) => ({ name, type: ["string", "number", "integer", "boolean"].includes(schema.type ?? "") ? schema.type ?? "json" : "json", description: schema.description ?? name, required: ((fn.inputSchema as {
                            required?: string[];
                        }).required ?? []).includes(name) })),
                    targets: (fn.tool.targets ?? view.actors.filter((actor) => actor.kind !== "human" && actor.lifecycle.kind !== "stopped" && reachesTools(program, actor.room)).map((actor) => actor.id)).map((actorId) => {
                        const target = view.actors.find((actor) => actor.id === actorId);
                        return { actorId, handle: target ? addressOf(target) : null };
                    }) }] : []));
        });
    }
    async moduleSource(runId: string, reference: string) { const program = this.#program(runId, reference); return { files: JSON.parse(await readFile(path.join(program.directory, "sources.json"), "utf8")) as ActorProgramSource[] }; }
    frame(runId: string, viewId: string, revision: string) {
        const program = this.#program(runId, viewId);
        const view = program.views.find((item) => item.id === viewId);
        if (!view || program.revision !== revision)
            throw new Error("The view was replaced or removed.");
        if (!program.stylesFile)
            throw new Error("The program comes from an older activation without a stylesheet file. Please activate again.");
        const frameStyles = readFileSync(path.join(program.directory, program.stylesFile), "utf8");
        return { ...view, styles: `${frameStyles}\n${view.styles}`, platformVersion: 2 as const, clientJavaScript: readFileSync(path.join(program.directory, view.clientFile), "utf8") };
    }
    installedTools(context: PluginContext): RunFunction[] {
        return this.programsOf(context.view).flatMap((program) => program.functions.flatMap((fn) => !fn.tool || (fn.tool.targets ? !fn.tool.targets.includes(context.actorId) : !reachesTools(program, context.actor.room)) ? [] : [defineRunFunction({
                name: fn.tool.name, label: fn.label, description: fn.description, schema: fn.inputSchema as TSchema, resultSchema: fn.resultSchema as TSchema, available: exposed, executionMode: "sequential",
                run: async (scope, id, input) => {
                    const descriptorsFor = (capabilityIds: readonly string[]) => agentCapabilityBinding(context.actor, scope.availableFunctions(), capabilityIds, new Set()).descriptors;
                    return this.#executeFunction(context.runId, program, fn, input, { id, kind: "tool", principal: { id: context.actorId, kind: context.actor.kind === "script" ? "script" : "agent" }, descriptorsFor, call: (name, value, index) => scope.invokeFunction(`${id}:capability:${index}`, name, value) }, scope.signal ?? new AbortController().signal);
                },
            })]));
    }
    async #serial<T>(runId: string, actorId: string, signal: AbortSignal, execute: () => Promise<T>): Promise<T> {
        const permit = this.invocationPermit(runId);
        const key = `${runId}\0${actorId}`;
        const previous = this.#queues.get(key) ?? Promise.resolve();
        const operation = previous.then(() => { signal.throwIfAborted(); if (permit !== this.invocationPermit(runId))
            throw new Error("The run was stopped before the function started."); this.actor(runId, actorId); return execute(); });
        const queued = operation.then(() => undefined, () => undefined);
        this.#queues.set(key, queued);
        try {
            return await operation;
        }
        finally {
            if (this.#queues.get(key) === queued)
                this.#queues.delete(key);
        }
    }
    /** state replaces the committed actor state as the starting point, for a later round of the same evaluation. */
    async #backend(runId: string, program: ActorProgramDefinition, input: unknown, binding: BackendBinding, descriptors: readonly RunCapabilityDescriptor[], signal: AbortSignal, state?: JsonValue): Promise<{
        result: unknown;
        logs: string[];
        state: JsonValue;
        initial: ActorDataState;
    }> {
        if (!program.backendFile)
            throw new Error("The actor has no TypeScript backend.");
        const current = this.#program(runId, program.name);
        if (current.revision !== program.revision)
            throw new Error("The actor package was replaced.");
        const logs = binding.output ?? [];
        let calls = 0;
        const initial = this.data(runId, program.actorId);
        const result = await this.runtime().nativeTypeScriptExecutor.execute({
            program: { entry: program.backendFile, files: [{ fileName: program.backendFile, text: await readFile(path.join(program.directory, program.backendFile), "utf8") }], exportName: "handle" },
            instanceId: this.#instance(program), cwd: program.directory, input, state: state ?? initial.values, ...(program.isolated ? { isolated: true } : {}),
            std: { now: new Date().toISOString(), idPrefix: binding.id }, context: { runId, actor: { id: program.actorId, handle: addressFrom(this.actor(runId, program.actorId), this.#roomOf(runId, binding.principal.id)) }, invocationId: binding.id, invocationKind: binding.kind, principal: binding.principal, capabilities: descriptors },
        }, { signal, log: (value) => { if (logs.length < 100)
                logs.push((typeof value === "string" ? value : JSON.stringify(value)).slice(0, 2000)); }, call: async (name, value) => {
                const capability = descriptors.find((entry) => entry.id === name);
                if (!capability)
                    throw new Error(`Capability ${name} is not declared.`);
                if (++calls > 64)
                    throw new Error("A call may run at most 64 capabilities.");
                if (program.functions.some((fn) => fn.tool?.name === name))
                    throw new Error("An actor function must not call itself through a tool; use a shared TypeScript function.");
                checked(capability.schema, value, `Input ${name}`);
                const output = await binding.call(name, value, calls);
                return checked(capability.resultSchema, output, `Result ${name}`);
            } });
        signal.throwIfAborted();
        this.actor(runId, program.actorId);
        return { result: result.result, logs, state: checked(program.stateSchema, result.state, "Actor state"), initial };
    }
    /** One evaluation of a state-aware program: rounds only add the hashes of files it first watches, and the state commits once at the end. */
    async #evaluate(request: TurnRequest<"script">, program: ActorProgramDefinition, binding: BackendBinding, descriptors: readonly RunCapabilityDescriptor[], signal: AbortSignal, message: { name: string; value: JsonValue } | null): Promise<void> {
        const committed = this.data(request.runId, program.actorId);
        const watched = programSummaryOf(committed.values)?.waiting?.file?.path;
        let world: ProgramWorld = { now: request.startedAt, timeZone: serverTimeZone(), revision: program.revision, message, files: watched ? await this.#fileStates(program, [watched]) : {} };
        let state = committed.values as JsonValue;
        let outcome: ProgramOutcome;
        for (let round = 1; ; round += 1) {
            const result = await this.#backend(request.runId, program, { kind: "evaluate", world }, binding, descriptors, signal, state);
            state = result.state;
            outcome = outcomeOf(result.result);
            if (outcome.needs.length === 0 || round === 3)
                break;
            world = { ...world, files: { ...world.files, ...await this.#fileStates(program, outcome.needs) } };
        }
        this.#commitState(request.runId, program.actorId, state, committed);
        if (message && !outcome.consumed)
            binding.output?.push(`No receive waits for ${message.name}; the message was dropped.`);
        if (outcome.status === "failed" || outcome.status === "blocked")
            throw new Error(outcome.error ?? `The program is ${outcome.status}.`);
    }
    async #fileStates(program: ActorProgramDefinition, files: readonly string[]): Promise<Record<string, ProgramFile>> {
        return Object.fromEntries(await Promise.all(files.map(async (file) => [file, await permittedFileHash(program.permissions ?? {}, file).then((hash): ProgramFile => ({ hash }), (error: unknown): ProgramFile => ({ error: errorText(error) }))] as const)));
    }
    /** A message goes as an ActorInput to the program's own actor, and only while a receive of that name waits. */
    #deliverMessage(runId: string, program: ActorProgramDefinition, name: string, value: JsonValue): JsonValue {
        const view = this.view(runId);
        const waiting = programSummaryOf(this.data(runId, program.actorId, view).values)?.waiting;
        if (waiting?.message !== name)
            throw new Error(`@${program.actorHandle} does not wait for ${name} now${waiting ? `; it waits at ${waiting.position}` : ""}.`);
        const state = this.#script(runId, view);
        const live = this.#liveCommands(runId, new Set([program.actorId]), view);
        if (state.deliveries.some((delivery) => delivery.kind === "message" && delivery.actorId === program.actorId && live.has(delivery.commandId)))
            throw new Error(`A message to @${program.actorHandle} is still on its way; send again once it has arrived.`);
        const commandId = `actor-program-message:${randomUUID()}`;
        this.#writeScript(runId, { ...state, deliveries: [...state.deliveries, { commandId, actorId: program.actorId, kind: "message", name }] }, commandId, view);
        try {
            this.runtime().enqueueInput({ actorId: this.ownerId(runId), commandId }, runId, { actorId: program.actorId, presentation: "background", content: JSON.stringify({ message: name, value }) });
        }
        catch (error) {
            const current = this.#script(runId);
            this.#writeScript(runId, { ...current, deliveries: current.deliveries.filter((entry) => entry.commandId !== commandId) });
            throw error;
        }
        return { queued: true };
    }
    #commitState(runId: string, actorId: string, state: JsonValue, initial: ActorDataState): void {
        if (canonicalHash(state) === canonicalHash(initial.values))
            return;
        if (this.data(runId, actorId).revision !== initial.revision)
            throw new Error("The actor state was changed during the call. Call again.");
        this.runtime().replaceActorState(this.operatorContext(runId), runId, actorId, state);
    }
    #executeFunction(runId: string, bound: ActorProgramDefinition, declared: ActorFunctionDefinition, input: unknown, binding: BackendBinding, signal: AbortSignal): Promise<JsonValue> {
        const functionOf = (program: ActorProgramDefinition): ActorFunctionDefinition => {
            const fn = program.functions.find((entry) => entry.id === declared.id);
            if (!fn)
                throw new Error("The function is not declared.");
            return fn;
        };
        return this.#serial(runId, bound.actorId, signal, async () => {
            if (bound.capabilitiesAsActor && binding.kind === "tool" && binding.principal.id !== bound.actorId && declared.capabilityIds.length)
                throw new Error("This function's external capabilities require the app actor. Trigger its input instead.");
            const { program, contract: fn, descriptors } = await this.#bound(runId, bound.actorId, bound.revision, signal, functionOf, binding.descriptorsFor);
            const value = checked(fn.inputSchema, input, `Input ${fn.id}`);
            if (fn.message)
                return checked(fn.resultSchema, this.#deliverMessage(runId, program, fn.id, value), `Result ${fn.id}`);
            const result = await this.#backend(runId, program, { kind: "function", functionId: fn.id, input: value }, binding, descriptors, signal);
            const output = checked(fn.resultSchema, result.result, `Result ${fn.id}`);
            this.#commitState(runId, program.actorId, result.state, result.initial);
            return output;
        });
    }
    async runInput(request: TurnRequest<"script">, signal: AbortSignal): Promise<TurnResult> {
        this.#knownRuns.add(request.runId);
        const output: string[] = [];
        try {
            const inputOf = (program: ActorProgramDefinition) => {
                if (!program.input)
                    throw new Error("This TypeScript actor has no onInput handler.");
                return program.input;
            };
            const descriptorsFor = (capabilityIds: readonly string[]) => agentCapabilityBinding(this.actor(request.runId, request.agentId), request.tools, capabilityIds, new Set()).descriptors;
            await this.#serial(request.runId, request.agentId, signal, async () => {
                const { program, descriptors } = await this.#bound(request.runId, request.agentId, undefined, signal, inputOf, descriptorsFor);
                const binding: BackendBinding = { id: request.turnId, kind: "input", principal: { id: request.agentId, kind: "script" }, descriptorsFor, output, call: (name, input, index) => request.invoke(`${request.turnId}:capability:${index}`, name, input) };
                const view = this.view(request.runId);
                const original = this.#originalInput(view, request.input);
                const trigger = program.stateAware ? undefined : this.#triggerOf(request.runId, request.agentId, original.sequence, view);
                const recognized = this.#recognize(request.runId, request.agentId, original, original.id !== request.input.id, view);
                if (program.stateAware)
                    return this.#evaluate(request, program, binding, descriptors, signal, recognized && "message" in recognized ? recognized.message : null);
                const result = await this.#backend(request.runId, program, { kind: "input", input: { ...scriptInputOf(request.input), ...trigger ? { trigger } : {} }, ...recognized }, binding, descriptors, signal);
                const finishes = this.#finishesOf(request.runId, program, result.result);
                this.#commitState(request.runId, request.agentId, result.state, result.initial);
                this.#deliverResults(request, program, finishes);
            });
            return { failure: null, usage: emptyUsage() };
        }
        catch (error) {
            return { failure: errorText(error), usage: emptyUsage() };
        }
        finally {
            for (const text of output) request.emit({ kind: "runtime", text });
        }
    }
    invocationPermit(runId: string): number { if (this.#shuttingDown || this.#stopping.has(runId))
        throw new Error("The run is being stopped."); return this.#epochs.get(runId) ?? 0; }
    startInvocation(runId: string, viewId: string, revision: string, functionId: string, requestId: string, input: unknown, permit = this.invocationPermit(runId)) {
        const view = this.view(runId);
        const program = this.#program(runId, viewId, view);
        if (!program.views.some((view) => view.id === viewId))
            throw new Error("The view is unknown.");
        return this.#start(runId, program, viewId, revision, functionId, requestId, input, permit, view);
    }
    startFunctionInvocation(runId: string, actorHandle: string, revision: string, functionId: string, requestId: string, input: unknown, permit = this.invocationPermit(runId)) {
        if (!this.runtime().hasRun(runId))
            throw new Error("The actor publishes no program.");
        const view = this.view(runId);
        const program = this.programsOf(view).find((entry) => entry.actorHandle === handleKey(actorHandle));
        if (!program)
            throw new Error("The actor publishes no program.");
        return this.#start(runId, program, program.name, revision, functionId, requestId, input, permit, view);
    }
    #start(runId: string, program: ActorProgramDefinition, viewId: string, revision: string, functionId: string, requestId: string, input: unknown, permit: number, view: RunView): ActorFunctionInvocation {
        this.#knownRuns.add(runId);
        if (permit !== this.invocationPermit(runId))
            throw new Error("The run has been stopped in the meantime.");
        if (program.revision !== revision)
            throw new Error("The actor package was replaced. Refresh the view.");
        const fn = program.functions.find((entry) => entry.id === functionId);
        if (!fn)
            throw new Error("The function is not declared.");
        const state = this.#invocations(runId, view);
        const prior = state.invocations.find((entry) => entry.requestId === requestId);
        if (prior) {
            if (prior.actorId !== program.actorId || prior.actionId !== functionId || prior.revision !== revision || canonicalHash(prior.input) !== canonicalHash(input))
                throw new Error("The request ID was already used for another call.");
            return prior;
        }
        if (!requestId || requestId.length > 200 || state.requestIds.includes(requestId))
            throw new Error("Invalid or already processed request ID.");
        if (state.requestIds.length >= 10000)
            throw new Error("The run has reached its call limit.");
        if ([...this.#active.values()].filter((entry) => entry.runId === runId).length >= 8)
            throw new Error("Eight actor functions are already running.");
        checked(fn.inputSchema, input, "Function input");
        const invocation: ActorFunctionInvocation = { id: randomUUID(), requestId, actorId: program.actorId, actorHandle: program.actorHandle, appId: viewId, revision, actionId: functionId, input, output: [], createdAt: new Date().toISOString(), status: "queued" };
        this.#persistInvocation(runId, invocation, true);
        const controller = new AbortController();
        const completed = Promise.resolve().then(async () => {
            const started = { ...invocation, status: "running" as const, startedAt: new Date().toISOString() };
            this.#persistInvocation(runId, started);
            const output: string[] = [];
            let result: JsonValue;
            try {
                if (fn.confirmation && !await this.#confirm(runId, invocation, fn.confirmation, controller.signal))
                    throw new Error("The function was not confirmed.");
                const capabilityActor = program.capabilitiesAsActor ? this.actor(runId, program.actorId) : undefined;
                const tools = capabilityActor ? await this.#options.agentToolsFor(runId, capabilityActor.id) : [];
                const descriptorsFor = (capabilityIds: readonly string[]) => {
                    if (capabilityActor) agentCapabilityBinding(capabilityActor, tools, capabilityIds, new Set());
                    return operatorCapabilityBinding(capabilityActor?.id ?? this.ownerId(runId), this.#options.operations.list(), capabilityIds).descriptors;
                };
                const principal = capabilityActor ? { id: capabilityActor.id, kind: "script" as const } : { id: this.ownerId(runId), kind: "operator" as const };
                result = await this.#executeFunction(runId, program, fn, input, { output, id: invocation.id, kind: "app-action", principal, descriptorsFor, call: async (name, value, index) => {
                        const operation = this.#options.operations.operation(name)!;
                        const id = `${invocation.id}:capability:${index}`;
                        const confirmation = operation.operator === "confirm" ? await this.#confirm(runId, invocation, `Run ${operation.label}?`, controller.signal, value) : true;
                        if (!confirmation)
                            throw new Error("The action was not confirmed.");
                        const operationContext: OperationContext = capabilityActor
                            ? { runId, invocationId: id, principal: { kind: "agent", actorId: capabilityActor.id, turnId: null }, signal: controller.signal }
                            : { runId, invocationId: id, principal: { kind: "operator", actorId: this.ownerId(runId) }, signal: controller.signal, ...(operation.operator === "confirm" ? { operatorConfirmation: { operationId: name, invocationId: id, inputHash: canonicalHash(value) } } : {}) };
                        return this.#options.operations.invoke(name, operationContext, value);
                    } }, controller.signal);
            }
            catch (error) {
                this.#persistInvocation(runId, { ...started, status: controller.signal.aborted ? "cancelled" : "failed", error: errorText(error).slice(0, 8000), finishedAt: new Date().toISOString() });
                return;
            }
            this.#persistInvocation(runId, { ...started, status: "succeeded", result, output, finishedAt: new Date().toISOString() });
        }).catch((error) => console.error("Actor function background task failed:", error))
            .finally(() => this.#active.delete(invocation.id));
        this.#active.set(invocation.id, { runId, actorId: program.actorId, controller, completed });
        return invocation;
    }
    invocation(runId: string, reference: string, id: string): ActorFunctionInvocation {
        const invocation = this.#invocations(runId).invocations.find((entry) => entry.id === id && (entry.appId === reference || entry.actorHandle === handleKey(reference)));
        if (!invocation)
            throw new Error("The function call is unknown.");
        return invocation;
    }
    #invocations(runId: string, view?: Pick<RunView, "pluginStates">): InvocationState {
        const state = view ? view.pluginStates.find((entry) => entry.pluginId === ACTOR_INVOCATIONS_STATE_ID && entry.scope.kind === "run")?.state
            : this.runtime().select(runId, (state) => [...state.pluginStates.values()].find((entry) => entry.pluginId === ACTOR_INVOCATIONS_STATE_ID && entry.scope.kind === "run")?.state);
        return (state as unknown as InvocationState) ?? { version: 1, invocations: [], requestIds: [] };
    }
    #persistInvocation(runId: string, invocation: ActorFunctionInvocation, remember = false): void {
        try {
            this.#replaceInvocation(runId, invocation, remember);
        }
        catch (error) {
            throw new Error(`Could not persist ${invocation.status} actor function invocation ${invocation.id} for actor ${invocation.actorId} in run ${runId}: ${errorText(error)}`, { cause: error });
        }
    }
    #replaceInvocation(runId: string, invocation: ActorFunctionInvocation, remember = false): void {
        const current = this.#invocations(runId);
        const entries = [...current.invocations.filter((entry) => entry.id !== invocation.id), invocation];
        const active = entries.filter((entry) => entry.status === "queued" || entry.status === "running");
        const finished = entries.filter((entry) => entry.status !== "queued" && entry.status !== "running").slice(-20);
        const state: InvocationState = { version: 1, invocations: [...active, ...finished], requestIds: remember ? [...current.requestIds, invocation.requestId] : current.requestIds };
        while (jsonBytes(state) > MAX_INVOCATIONS_STATE_BYTES && finished.length) {
            finished.shift();
            state.invocations = [...active, ...finished];
        }
        assertJsonValue(state, "Actor calls");
        this.runtime().replacePluginState(this.operatorContext(runId), runId, { pluginId: ACTOR_INVOCATIONS_STATE_ID, scope: { kind: "run" }, state });
    }
    async #confirm(runId: string, invocation: ActorFunctionInvocation, question: string, signal: AbortSignal, input = invocation.input): Promise<boolean> {
        const outcome = await this.#options.askService().ask({ runId, agentId: this.ownerId(runId), turnId: null, commandId: `actor-confirm:${randomUUID()}` }, { questions: [{ question: `${question}\nInput: ${JSON.stringify(input).slice(0, 500)}`, header: "Confirm", options: [{ label: "Run", description: "Run the function with this input." }, { label: "Cancel", description: "Do not run it." }], multiSelect: false }], description: `Function ${invocation.actionId} of @${invocation.actorHandle}`, parameters: { source: ACTOR_PROGRAMS_STATE_ID, invocationId: invocation.id } }, signal);
        const answer = outcome.kind === "answered" ? outcome.answers[0] : undefined;
        return answer !== undefined && "selected" in answer && answer.selected[0] === "Run";
    }
    #program(runId: string, reference: string, view = this.view(runId)): ActorProgramDefinition {
        const entries = view.pluginStates.filter((entry) => {
            if (entry.pluginId !== ACTOR_PROGRAMS_STATE_ID || entry.scope.kind !== "actor")
                return false;
            const program = (entry.state as unknown as ActorProgramState | null)?.program;
            return program?.name === reference || typeof program?.name === "string" && reference.startsWith(`${program.name}--`);
        });
        const program = this.programsOf({ ...view, pluginStates: entries }).find((entry) => entry.name === reference || entry.views.some((view) => view.id === reference));
        if (!program)
            throw new Error(`Actor package ${reference} is not active.`);
        return program;
    }
    #instance(program: ActorProgramDefinition): string { return `actor:${program.actorId}:${program.revision}`; }
    #assertName(name: string): void { if (!NAME.test(name))
        throw new Error("Package names begin with a lowercase letter and contain at most 64 lowercase letters, digits, or hyphens."); }
    #assertKey(key: string): void { if (!KEY.test(key))
        throw new Error("Package names begin with a lowercase letter and contain at most 64 lowercase letters, digits, or hyphens, after room. for a room's package."); }
    #assertIdle(runId: string, actorId: string): void { if (this.#queues.has(`${runId}\0${actorId}`) || [...this.#active.values()].some((entry) => entry.runId === runId && entry.actorId === actorId))
        throw new Error("The actor still has running functions or inputs."); }
    async stopActor(runId: string, actorId: string): Promise<void> {
        const active = [...this.#active.values()].filter((entry) => entry.runId === runId && entry.actorId === actorId);
        active.forEach((entry) => entry.controller.abort(new Error("Actor stopped.")));
        const state = this.view(runId).pluginStates.find((entry) => entry.pluginId === ACTOR_PROGRAMS_STATE_ID && entry.scope.kind === "actor" && entry.scope.actorId === actorId)?.state as unknown as ActorProgramState | undefined;
        if (state?.program)
            await this.runtime().nativeTypeScriptExecutor.stopInstance(runId, this.#instance(state.program));
        await Promise.allSettled(active.map((entry) => entry.completed));
    }
    async stopRun(runId: string): Promise<void> {
        this.#epochs.set(runId, (this.#epochs.get(runId) ?? 0) + 1);
        this.#stopping.add(runId);
        try {
            const active = [...this.#active.values()].filter((entry) => entry.runId === runId);
            active.forEach((entry) => entry.controller.abort(new Error("Run stopped.")));
            await this.runtime().nativeTypeScriptExecutor.stopRun(runId);
            await Promise.allSettled([...active.map((entry) => entry.completed), ...[...this.#queues].filter(([key]) => key.startsWith(`${runId}\0`)).map(([, queue]) => queue)]);
        }
        finally {
            this.#stopping.delete(runId);
        }
    }
    waitForRunSettlement(runId: string): Promise<void> { return Promise.allSettled([...this.#active.values()].filter((entry) => entry.runId === runId).map((entry) => entry.completed).concat([...this.#queues].filter(([key]) => key.startsWith(`${runId}\0`)).map(([, queue]) => queue))).then(() => undefined); }
    /** Once per run and server process: calls a previous process left open are cancelled, calls of this process keep running. */
    async prepareSession(runId: string): Promise<void> {
        this.#knownRuns.add(runId);
        if (this.#recovered.has(runId) || !this.runtime().hasRun(runId))
            return;
        this.#recovered.add(runId);
        for (const invocation of this.#invocations(runId).invocations)
            if ((invocation.status === "queued" || invocation.status === "running") && !this.#active.has(invocation.id))
                this.#replaceInvocation(runId, { ...invocation, status: "cancelled", error: "The server was stopped during the call.", finishedAt: new Date().toISOString() });
    }
    async stopSession(runId: string, _signal?: AbortSignal): Promise<void> { this.triggers.stop(runId); await this.stopRun(runId); }
    async disposeRun(runId: string): Promise<void> { await this.stopRun(runId); }
    async deleteSession(runId: string): Promise<void> {
        this.triggers.forget(runId);
        await this.stopRun(runId);
        this.#recovered.delete(runId);
        for (const directory of this.#identities.keys())
            if (directory.startsWith(`${this.#options.directoryFor(runId)}${path.sep}`))
                this.#identities.delete(directory);
        await rm(this.#options.directoryFor(runId), { recursive: true, force: true });
    }
    async shutdown(): Promise<void> {
        await this.triggers.shutdown();
        this.#shuttingDown = true;
        await Promise.allSettled([...this.#knownRuns].map((runId) => this.stopRun(runId)));
    }
}
