import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ModelRuntime } from "@ragents/agent";
import { FILE_OPERATIONS } from "@ragents/workspace-executor";
import {
  DirectoryArtifactContents,
  DomainError,
  Journal,
  LiveBus,
  Orchestration,
  AgentLoopDriver,
  attachmentInputKind,
  RunStopper,
  type PluginHost,
  ToolRegistry,
  TurnScheduler,
  FixedWorkspaces,
  claimTurn,
  runtimeMethods,
  artifactContentRoute,
  type AccessContext,
  type RunRightsKind,
  type MethodContribution,
  type HttpRouteContribution,
  runtimeServices,
  resolveExecution,
  throwRejected,
  type AgentProfile,
  type CatalogModel,
  type ExecutableActor,
  type ModelCatalog,
  type AgentContributionContext,
  type AgentRuntimeContext,
  type PromptRenderContext,
  type PublicPromptContribution,
  type PublicPromptSnapshot,
  type RunStopBoundary,
  type RunStopOperation,
  type RunView,
  type TurnSchedulerOptions,
  type TurnUsage,
  type StartOptionContributionRegistry,
  type Workspaces,
} from "@ragents/engine";
import { config } from "../config.js";
import { modelLabel } from "../plugin-support/model-aliases.js";
import { accessibleRunView } from "../access-projection.js";
import { assertRunRights } from "../api/rights.js";
import { runOwnerOf, runOwnerOnly, runSharingOf } from "./run-owner.js";
import { layout } from "../layout.js";
import { renderSystemPromptOption, systemPromptSelectionPromptIds } from "../plugin-support/prompt.js";
import { assertCurrentLayoutContract } from "../plugin-support/removed-layout.js";
import { assertCurrentQuestionShape } from "../plugin-support/removed-question-shape.js";
import { actorProgramsToken } from "../plugin-support/actor-programs/service.js";
import { skillOfDirectory } from "../plugin-support/skills.js";
import { selectedSystemPrompts } from "../plugin-support/system-prompts.js";
import { productAgent, productRuntimeToken, type ActorRole, type ProductActor } from "./product-runtime.js";
import { storedStartOption, storedSystemPrompt } from "./start-option-state.js";
import { unreadForkNote } from "./fork-note.js";
import { restartStartOptionId } from "../plugin-support/start-options-contract.js";
import { chatAgentSpawnSettings, chatModelSelection, currentAgentEquipment, isChatAgent, selectedAgentTools, storedModelChoice } from "./chat-agent.js";
import { runtimeBridgeToken } from "./runtime-bridge.js";
import type { SkillReader } from "./host-services.js";
import { workspaceRuntimeToken, type SessionWorkspace } from "./workspace-runtime.js";
import { globalChatToken, globalRunPolicyOf } from "./global-chat.js";
import { NodeTypeScriptExecutor } from "../plugin-support/native-typescript-executor.js";
import { sandboxServicesToken, type SandboxServices } from "../plugin-support/workspace-sandbox-host.js";

const FINAL_RUN_STOP_TIMEOUT_MS = 15_000;

type RememberedWorkspace = {
  readonly cwd: string;
  readonly description?: string | SessionWorkspace["descriptionForTools"];
};

export class SessionWorkspaces implements Workspaces {
  readonly #roots = new Map<string, RememberedWorkspace>();
  readonly #sandbox: () => Pick<SandboxServices, "execute" | "serverProcessContextFor">;
  readonly #ready: (runId: string, signal: AbortSignal) => Promise<void>;

  /** The access to the runs' workspace, attachment storage and server execution folder. */
  constructor(sandbox: () => Pick<SandboxServices, "execute" | "serverProcessContextFor">, ready: (runId: string, signal: AbortSignal) => Promise<void> = async () => {}) {
    this.#sandbox = sandbox;
    this.#ready = ready;
  }

  waitUntilReady(runId: string, signal: AbortSignal): Promise<void> { return this.#ready(runId, signal); }

  remember(runId: string, cwd: string, description?: RememberedWorkspace["description"]): void {
    this.#roots.set(runId, { cwd, ...(description ? { description } : {}) });
  }

  forget(runId: string): void {
    this.#roots.delete(runId);
  }

  ensure(runId: string): string {
    const root = this.#roots.get(runId);
    if (!root) throw new Error(`No working directory is known for run ${runId}`);
    return root.cwd;
  }

  description(runId: string, toolNames: readonly string[]): string | undefined {
    const description = this.#roots.get(runId)?.description;
    return typeof description === "function" ? description(toolNames) : description;
  }

  async storeAttachment(runId: string, name: string, content: Uint8Array, reuseIdentical?: boolean): Promise<string> {
    const stored = await this.#sandbox().execute(runId, FILE_OPERATIONS.attach, { name, content: Buffer.from(content).toString("base64"), ...(reuseIdentical ? { reuseIdentical: true } : {}) });
    const storedName = (stored as { name?: unknown } | null)?.name;
    if (typeof storedName !== "string") throw new Error(`The executor reports no name for the attachment ${name}`);
    return storedName;
  }
}

class ProductCatalog implements ModelCatalog {
  readonly #profiles: () => readonly AgentProfile[];
  readonly modelList: readonly CatalogModel[];
  readonly #runtimes: () => readonly { id: string; title: string }[];

  constructor(models: readonly CatalogModel[], profiles: () => readonly AgentProfile[], runtimes: () => readonly { id: string; title: string }[]) {
    this.#profiles = profiles;
    this.modelList = models;
    this.#runtimes = runtimes;
  }

  async models() {
    return this.modelList;
  }

  profiles() {
    return this.#profiles();
  }

  runtimes() { return this.#runtimes(); }
}

export interface EngineOptions {
  plugins: PluginHost;
  workspaces: SessionWorkspaces;
  modelRuntime?: Promise<ModelRuntime>;
  abortRunStart?: (runId: string) => void;
  assertAvailable: () => void;
  assertRunUsable: (runId: string) => void;
}

export interface Engine {
  runtime: Orchestration;
  journal: Journal;
  scheduler: TurnScheduler;
  live: LiveBus;
  catalog: ModelCatalog & { readonly modelList: readonly CatalogModel[] };
  systemPrompt: string;
  startOptions: StartOptionContributionRegistry;
  inputCapabilities: (provider: string, model: string) => Promise<readonly string[]>;
  contextLimits: (provider: string, model: string) => Promise<{ contextWindow: number; compactionThreshold: number }>;
  promptContributions: readonly PublicPromptContribution[];
  runtimeContracts: readonly RuntimeContract[];
  start: () => void;
  methods: readonly MethodContribution[];
  artifactRoute: HttpRouteContribution;
  stopRun: RunStopOperation;
  /** The skill folders a reader reaches under `@skills`; for an agent the same as its skill overview. */
  skillFolders: (reader?: SkillReader) => Promise<readonly string[]>;
  shutdown: () => Promise<void>;
}

export interface RuntimeContract {
  audience: "chat" | "agent";
  content: string;
}

const outputContractFor = (role: ActorRole): string => role === "primary"
  ? "Your model text is shown in the chat with the user. Respond naturally as text."
  : "Respond naturally in the model text.";

const coreContractFor = (_actor: ExecutableActor, tools: readonly string[]): string =>
  tools.includes("typescript_eval") && (tools.includes("event_query") || tools.includes("event_subscribe")) ? [
    "Everything you write in the model text is automatically recorded as an event.",
    "Your turn ends as soon as you no longer call a tool. After that you are idle until the next ActorInput.",
  ].join("\n") : "";

export const createEngine = async (options: EngineOptions): Promise<Engine> => {
  await mkdir(layout.runsDir, { recursive: true });
  await mkdir(layout.artifactsDir, { recursive: true });

  const nativeTypeScriptExecutor = new NodeTypeScriptExecutor({
    directoryFor: (runId) => path.join(layout.sessionDir(runId), "native-programs"),
    serverProcessContextFor: (runId) => options.plugins.service(sandboxServicesToken).serverProcessContextFor(runId),
    isolatedProcessContextFor: (runId, directories, readable) => options.plugins.service(sandboxServicesToken).isolatedProcessContextFor(runId, directories, readable),
  });
  const actorPrograms = options.plugins.optionalService(actorProgramsToken);
  const productRuntime = options.plugins.service(productRuntimeToken);
  const defaultAgent = productAgent(productRuntime, productRuntime.defaultAgent);
  options.plugins.skills.assertAgentsDeclared(productRuntime.agents.map((agent) => agent.name));
  const globalChat = options.plugins.optionalService(globalChatToken);
  const coordinatorTools = globalChat?.toolNames ?? null;
  const services = {
    ...runtimeServices, nativeTypeScriptExecutor, ...(actorPrograms ? {actorPrograms} : {}),
    resolveAgent: currentAgentEquipment(productRuntime.agents, defaultAgent, (runId) => globalChat?.isCoordinator(runId) ? coordinatorTools : null),
  };
  const journal = new Journal(layout.runsDir, services, {
    validateRecord: (record) => {
      assertCurrentLayoutContract(record);
      assertCurrentQuestionShape(record);
    },
  });
  const runtime = new Orchestration(journal, services, new DirectoryArtifactContents(layout.artifactsDir), (event) => options.plugins.accessProjections.eventVisible(event), {
    enabled: (state) => {
      const value = storedStartOption(state, restartStartOptionId);
      if (value !== undefined && value !== "on" && value !== "off") throw new Error("The stored restart option must be on or off");
      return config.resumeAfterRestart && value !== "off";
    },
    available: (runId) => {
      try { options.assertRunUsable(runId); return true; }
      catch (error) {
        if (error instanceof DomainError) return false;
        throw error;
      }
    },
  });
  const roleFor = (runId: string, actor: ProductActor): ActorRole =>
    runtime.select(runId, (state) => productRuntime.roleFor(state, actor));
  const isChatActor = (runId: string, actorId: string) => runtime.select(runId, (state) => isChatAgent(state, actorId));
  const agentOfActor = (runId: string, actorId: string): string | undefined => {
    const actor = runtime.select(runId, (state) => state.actors.get(actorId));
    if (!actor || actor.kind === "human") throw new Error(`The actor ${actorId} of run ${runId} is no executable actor`);
    return agentFor(actor, isChatActor(runId, actorId))?.name;
  };
  const contributionContextFor = (context: AgentRuntimeContext): AgentContributionContext => {
    const agent = agentOfActor(context.runId, context.agentId);
    return {
      runId: context.runId,
      agentId: context.agentId,
      ...(agent === undefined ? {} : { agent }),
      workspace: context.workspace,
      audience: context.audience ?? "agent",
    };
  };
  const skillsOf = async (context: AgentContributionContext): Promise<readonly string[]> =>
    globalChat?.isCoordinator(context.runId) ? [] : options.plugins.skills.resolve(context);
  const skillFolders = async (reader?: SkillReader): Promise<readonly string[]> => {
    if (reader === undefined) return options.plugins.skills.global();
    if (reader.actorId === undefined) return globalChat?.isCoordinator(reader.runId) ? [] : options.plugins.skills.shared(reader.runId);
    return skillsOf(contributionContextFor({
      runId: reader.runId,
      agentId: reader.actorId,
      workspace: options.workspaces.ensure(reader.runId),
      allowedToolNames: null,
      audience: isChatActor(reader.runId, reader.actorId) ? "chat" : "agent",
    }));
  };
  const agentRuntime = new AgentLoopDriver({
    modelRuntime: options.modelRuntime,
    audienceFor: (runId, actorId) => isChatActor(runId, actorId) ? "chat" : "agent",
    onDiagnostic: ({ type, message, context }) => {
      const log = `Agent runtime ${context.runId}/${context.agentId}: ${message}`;
      if (type === "error") console.error(log);
      else console.warn(log);
    },
    resolveSkills: async (context) => (await skillsOf(contributionContextFor(context))).map(skillOfDirectory),
    resolveHooks: (context) => options.plugins.agentRuntime.resolve(contributionContextFor(context)),
  });
  const configuredModels = await Promise.all(options.plugins.profiles.models().map(async (model) => {
    if (model.driver !== "agent") return model;
    const supported = await agentRuntime.thinkingCapabilities(model.provider, model.model);
    const invalid = model.thinking.filter((level) => !supported.includes(level));
    if (invalid.length) throw new Error(`The thinking levels ${invalid.join(", ")} do not exist for ${model.provider}/${model.model}; valid: ${supported.join(", ")}.`);
    return model;
  }));
  const masked = (await options.modelRuntime)?.getModels().find((model) => model.compaction?.maskThreshold !== undefined);
  if (masked && !options.plugins.agentRuntime.offersMasking())
    throw new Error(`The model ${modelLabel(masked.provider, masked.id)} sets compaction.maskThreshold, but no active plugin implements beforeMasking; add a plugin that masks tool results to host.PLUGINS or remove the value.`);
  const catalog = new ProductCatalog(configuredModels, () => options.plugins.profiles.profiles(), () => options.plugins.actorRuntimes.describe());
  for (const profile of catalog.profiles()) {
    if (profile.driver !== "agent" || !profile.storedDefault) resolveExecution(catalog, { profile: profile.name }, "profile-validation", configuredModels);
  }
  const globalAgent = globalChat ? productAgent(productRuntime, globalChat.agent ?? defaultAgent.name) : undefined;
  const globalProfile = catalog.profiles().find((profile) => profile.name === globalAgent?.name);
  if (globalChat?.model && globalProfile?.driver === "agent") {
    const models = await Promise.all(catalog.modelList.filter((model) => model.driver === "agent").map(async (model) => {
      return { ...model, input: await agentRuntime.inputCapabilities(model.provider, model.model) };
    }));
    await globalChat.model.initialize(models, {
      provider: globalProfile.provider, model: globalProfile.model,
      thinking: globalProfile.thinking ?? "high",
    }, () => {
      const kinds = journal.runIds().filter((runId) => globalChat.isCoordinator(runId)).flatMap((runId) => {
        const view = runtime.view(runId);
        const attachments = new Set(view.inputs.flatMap((input) => input.artifactIds));
        return view.artifacts.filter((artifact) => attachments.has(artifact.id)).map((artifact) => attachmentInputKind(artifact.mediaType));
      });
      return [...new Set(kinds)].filter((kind) => kind === "image" || kind === "video" || kind === "file");
    });
  }
  const registry = new ToolRegistry();
  for (const contributor of options.plugins.tools.entries()) registry.register(contributor);
  const live = new LiveBus({
    onListenerError: (error, context) => {
      const detail = error instanceof Error ? error.stack ?? error.message : String(error);
      console.error(`Live listener for ${context.runId}/${context.agentId}/${context.event.kind} failed: ${detail}`);
    },
  });
  const workspaceToolNaming = options.plugins.service(workspaceRuntimeToken).toolNaming;
  const script = options.plugins.scriptRuntime({
    runtime,
    catalog,
    registry,
    ...(workspaceToolNaming ? { workspaceTools: workspaceToolNaming } : {}),
  });
  const promptCatalog = productRuntime.systemPrompts();
  const catalogFunctions = defaultAgent.tools ?? "all";
  const catalogContext = { agent: defaultAgent.name, functions: catalogFunctions } as const;
  const baseSnapshot: PublicPromptSnapshot = await options.plugins.prompts.snapshot(catalogContext);
  const catalogSuffix = (await defaultAgent.suffix?.(catalogContext))?.trim();
  const optionTexts = new Map<string, string>();
  for (const option of promptCatalog.options) {
    const text = await renderSystemPromptOption(promptCatalog, { ...catalogContext, systemPromptIds: [option.id] });
    optionTexts.set(option.id, text.trim());
  }
  const promptIdsFor = (runId: string): readonly string[] => promptCatalog.mode === "fixed"
    ? promptCatalog.defaultIds
    : runtime.select(runId, (state) => storedSystemPrompt(state).promptIds) ?? promptCatalog.defaultIds;
  /** A contribution may read differently per run or be missing, e.g. the executor's shell platform or a plugin whose run condition does not apply; this also holds for the chosen system prompts. */
  const contentsFor = (runId: string | null, entries: readonly PublicPromptContribution[], texts: readonly string[], instructionsOnly = false, context?: PromptRenderContext): string[] => {
    const overrides = runId === null ? undefined : options.plugins.prompts.runOverrides(runId, new Set(entries.map((entry) => entry.id)), instructionsOnly, context);
    return entries.map((entry) => overrides?.get(entry.id)
      ?? (systemPromptSelectionPromptIds.has(entry.id) ? texts.join("\n\n") : entry.content));
  };
  const catalogContributions = baseSnapshot.contributions
    .filter((entry) => entry.delivery === "initial" && (!defaultAgent.suffix || !entry.suffix))
    .sort((left, right) => Number(left.suffix === true) - Number(right.suffix === true));
  const agentFor = (actor: ExecutableActor, chat: boolean) => {
    if (actor.kind !== "agent") return undefined;
    return actor.definition ? productAgent(productRuntime, actor.definition) : chat ? defaultAgent : undefined;
  };
  const chaptersFor = async (runId: string, actor: ExecutableActor, toolNames: readonly string[], functions: readonly string[]): Promise<string> => {
    const context = { functions, agent: agentFor(actor, isChatActor(runId, actor.id))?.name };
    const chapters = await options.plugins.prompts.describe(context, { delivery: "on-demand", toolNames });
    return contentsFor(runId, chapters, [], false, context).filter(Boolean).join("\n\n");
  };
  const catalogPromptFor = (runId: string | null) => {
    const ids = runId === null ? promptCatalog.defaultIds : promptIdsFor(runId);
    const texts = selectedSystemPrompts(promptCatalog, ids).map((option) => optionTexts.get(option.id) ?? "");
    return [...contentsFor(runId, catalogContributions, texts), catalogSuffix].filter(Boolean).join("\n\n");
  };
  const systemPrompt = catalogPromptFor(null);
  const basePromptFor = async (runId: string, actor: ExecutableActor, toolNames: readonly string[]) => {
    const chatAgent = isChatActor(runId, actor.id);
    const agent = agentFor(actor, chatAgent);
    const turn = actor.kind === "agent" && actor.lifecycle.kind === "running" && journal.hasRun(runId)
      ? { runId, actorId: actor.id, turnId: actor.lifecycle.turnId } : undefined;
    const context = { functions: toolNames, agent: agent?.name, turn };
    const role = roleFor(runId, actor);
    const global = chatAgent && globalChat?.isCoordinator(runId) ? globalChat : undefined;
    const contracts = agent?.suffix ? [] : global ? [outputContractFor("primary")] : [productRuntime.contract(role), outputContractFor(role)];
    const undeclared = actor.kind === "agent" && !actor.definition;
    const globalTools = global && undeclared ? selectedAgentTools(global.toolNames, defaultAgent.tools)! : toolNames;
    if (agent && undeclared) {
      // Old coordinators recorded the assembled catalog prompt, including any custom suffix.
      const snapshot = global
        ? [global.prompt(globalTools), (await agent.suffix?.({ ...context, functions: globalTools }))?.trim()].filter(Boolean).join("\n\n")
        : catalogPromptFor(runId);
      if (actor.prompt !== snapshot) {
        const prompt = [actor.prompt, ...contracts].filter(Boolean).join("\n\n");
        return { systemPrompt: prompt, instructionPrompt: prompt, ...(agent.suffix ? { suffix: "" } : {}) };
      }
    }
    const contributions = [...await options.plugins.prompts.describe(context, { delivery: "initial", excludeSuffix: !!agent?.suffix })]
      .sort((left, right) => Number(left.suffix === true) - Number(right.suffix === true));
    const bound = contributions.filter((entry) => entry.requiresTools.length > 0);
    const customSuffix = await agent?.suffix?.(context);
    const variants = (render: (instructionsOnly: boolean) => string) => ({
      systemPrompt: render(false), instructionPrompt: render(true), ...(customSuffix === undefined ? {} : { suffix: customSuffix }),
    });
    if (global) {
      const preamble = undeclared ? "" : await agent?.prompt(context);
      return variants((stable) => [preamble, global.prompt(globalTools), ...contentsFor(runId, bound, [], stable, context), ...contracts].filter(Boolean).join("\n\n"));
    }
    const share = chatAgent || runtime.select(runId, (state) => storedSystemPrompt(state).shareWithAgents);
    const texts = share ? [await renderSystemPromptOption(promptCatalog, { ...context, systemPromptIds: promptIdsFor(runId) })] : [];
    const selected = contributions.filter((entry) => systemPromptSelectionPromptIds.has(entry.id));
    if (agent) {
      const entries = share ? contributions : contributions.filter((entry) => !systemPromptSelectionPromptIds.has(entry.id));
      return variants((stable) => [...contentsFor(runId, entries, texts, stable, context), ...contracts].filter(Boolean).join("\n\n"));
    }
    return variants((stable) => {
      const shared = share && selected.length ? contentsFor(runId, selected, texts, stable, context) : texts;
      return [...shared, actor.kind === "agent" ? actor.prompt : "", ...contentsFor(runId, bound, texts, stable, context), ...contracts].filter(Boolean).join("\n\n");
    });
  };
  const schedulerOptions: TurnSchedulerOptions = {
    drivers: { agent: agentRuntime, ...(script ? { script: script.driver } : {}) },
    actorRuntimes: options.plugins.actorRuntimes.all(),
    catalog,
    workspaces: options.workspaces,
    registry,
    live,
    runAvailable: (runId) => {
      try { options.assertRunUsable(runId); return true; }
      catch (error) {
        if (error instanceof DomainError) return false;
        throw error;
      }
    },
    modelSelection: (turn, actor) => {
      if (actor.execution.driver.kind !== "agent") throw new Error("Model choice requires a model actor");
      const choice = runtime.select(turn.runId, (state) => isChatAgent(state, actor.id) ? storedModelChoice(state) : null);
      if (!choice || actor.kind !== "agent") return actor.execution.driver.config;
      if (globalChat?.isCoordinator(turn.runId) && globalChat.model) return globalChat.model.forTurn(runtime, turn.runId, actor.id, turn.turnId);
      return chatModelSelection(catalog, actor.definition ?? defaultAgent.name, choice, actor.execution.driver.config);
    },
    ...(workspaceToolNaming ? { workspaceToolNaming } : {}),
    basePrompt: basePromptFor,
    contract: coreContractFor,
    toolChapters: (runId, actor, toolNames, availableTools) => chaptersFor(runId, actor, toolNames, availableTools.map((tool) => tool.name)),
    inputOrientation: (runId, input) => globalChat?.inputOrientation && globalChat.isCoordinator(runId)
      ? globalChat.inputOrientation(runtime, runId, input)
      : runtime.select(runId, (state) => state.forkedFrom) ? unreadForkNote(runtime.recentEvents(runId), input.actorId) : "",
    onError: (error) => console.error(`Turn failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`),
  };
  const scheduler = new TurnScheduler(runtime, journal, schedulerOptions);
  const warmUpAgent = async (name: string, signal: AbortSignal): Promise<TurnUsage> => {
    const agent = productAgent(productRuntime, name);
    const previewJournal = new Journal(":memory:", services);
    const preview = new Orchestration(previewJournal, services);
    const runId = services.newId("run");
    const release = runtime.showPreview(runId, preview);
    try {
      const startOptions = options.plugins.startOptions;
      const run = preview.createRun({ commandId: "warm-up:run" }, {
        runId, agent: name, title: productRuntime.runTitle, ownerHandle: productRuntime.ownerHandle, ownerDisplayName: productRuntime.ownerDisplayName,
        initialPluginStates: startOptions.entries().map((entry) => ({
          pluginId: entry.option.id, state: startOptions.defaultValue(entry.option.id, { runId, userId: null, agent: name, values: {} }),
        })),
      });
      const execution = resolveExecution(catalog, { profile: name }, name, catalog.modelList);
      const settings = await chatAgentSpawnSettings(agent, agent.tools, agent.label ?? agent.name, execution);
      const spawned = preview.spawnAgent({ actorId: run.ownerId, commandId: "warm-up:spawn" }, runId, { ...settings, task: "Hello." });
      const input = spawned.inputs.at(-1)!;
      preview.selectPrimaryActor({ actorId: run.ownerId, commandId: "warm-up:primary" }, runId, input.actorId);
      const turn = claimTurn(preview, runId, input.actorId, input.id, "warm-up:turn");
      return await new TurnScheduler(preview, previewJournal, { ...schedulerOptions, workspaces: new FixedWorkspaces(layout.sessionDir(runId)) }).warmUp(turn, signal);
    } finally {
      release();
      previewJournal.close();
    }
  };
  const warmPromptCaches = async (signal: AbortSignal): Promise<void> => {
    const modelRuntime = await options.modelRuntime;
    const agents = productRuntime.agents.flatMap((agent) => {
      const profile = catalog.profiles().find((entry) => entry.name === agent.name);
      return profile?.driver === "agent" && modelRuntime?.getModel(profile.provider, profile.model)?.warmPromptCache ? [{ agent: agent.name, model: modelLabel(profile.provider, profile.model) }] : [];
    });
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort);
    const unsubscribe = journal.subscribe((events) => {
      if (events.some((event) => event.type === "turn.started")) abort();
    });
    try {
      for (const [index, { agent, model }] of agents.entries()) {
        if (scheduler.hasRunningTurn()) abort();
        const started = Date.now();
        try {
          controller.signal.throwIfAborted();
          const usage = await warmUpAgent(agent, controller.signal);
          console.log(`Prompt cache warm-up of ${agent} on ${model}: ${Date.now() - started} ms, ${usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens} prompt tokens`);
        } catch (error) {
          if (controller.signal.aborted) {
            console.log(`Prompt cache warm-up stopped; skipped: ${agents.slice(index).map((entry) => entry.agent).join(", ")}`);
            return;
          }
          console.warn(`Prompt cache warm-up of ${agent} on ${model} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", abort);
    }
  };
  const warmUpController = new AbortController();
  let warmUp: Promise<void> = Promise.resolve();
  const stopExternal: RunStopBoundary = (runId) => {
    options.abortRunStart?.(runId);
    return scheduler.haltRun(runId, async (runtimeStopped, runtimeSettled) => {
      const pluginStop = options.plugins.lifecycle.beginStopSession(runId);
      const boundedStop = settleRunStop(runId, [runtimeStopped, pluginStop.bounded]);
      let followFinalStop!: (bounded: Promise<void>) => void;
      const finalBounded = new Promise<void>((resolve) => { followFinalStop = resolve; });
      void finalBounded.catch((error: unknown) => console.error("Final plugin stop failed", error));
      const quarantine = (async () => {
        await Promise.allSettled([runtimeSettled, pluginStop.settled]);
        const afterStop = options.plugins.lifecycle.beginAfterStopSession(runId);
        followFinalStop(afterStop.bounded);
        const finalCleanup = await Promise.allSettled([afterStop.settled]);
        afterStop.release();
        pluginStop.release();
        throwRejected(finalCleanup, `Plugin follow-up for run ${runId} could not be cleaned up safely`);
      })();
      scheduler.quarantineRun(runId, quarantine);
      await boundedStop;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([quarantine, finalBounded]),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error(
              `The final stop of run ${runId} exceeded the time limit of ${FINAL_RUN_STOP_TIMEOUT_MS} ms; the run stays locked until cleanup.`,
            )), FINAL_RUN_STOP_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    });
  };
  const settleRunStop = async (runId: string, operations: readonly Promise<void>[]): Promise<void> => {
    const results = await Promise.allSettled(operations);
    throwRejected(results, `Run ${runId} could not be stopped completely`);
  };
  const runStopper = new RunStopper({
    runtime,
    interruptTurns: (runId, interruption) => scheduler.interruptRun(runId, interruption),
    stopExternal,
  });
  const runAccess = {
    global: globalRunPolicyOf(globalChat),
    ownerOf: (runId: string) => runOwnerOf(journal, runId),
    ownerOnly: (runId: string) => runOwnerOnly(journal, options.plugins.startOptions, runId),
    sharing: (runId: string) => runSharingOf(journal, runId),
  };
  const runtimeOptions = {
    runtime,
    assertAvailable: options.assertAvailable,
    assertRunUsable: options.assertRunUsable,
    assertRunRights: (access: AccessContext, runId: string, kind: RunRightsKind) => assertRunRights(access, runId, kind, runAccess),
    projectView: (view: RunView, access: AccessContext) => accessibleRunView(view, access, options.plugins.accessProjections),
    hasRun: (runId: string) => journal.hasRun(runId),
  };
  const methods = runtimeMethods({
    ...runtimeOptions,
    stopRun: runStopper.stop,
    interruptTurn: (runId, actorId, interruption) => scheduler.interruptTurn(runId, actorId, interruption),
  });
  const artifactRoute = artifactContentRoute(runtimeOptions);
  options.plugins.optionalService(runtimeBridgeToken)?.bind(runtime);

  return {
    runtime,
    journal,
    scheduler,
    live,
    catalog,
    systemPrompt,
    startOptions: options.plugins.startOptions,
    inputCapabilities: (provider, model) => agentRuntime.inputCapabilities(provider, model),
    contextLimits: (provider, model) => agentRuntime.contextLimits(provider, model),
    promptContributions: baseSnapshot.contributions,
    runtimeContracts: defaultAgent.suffix ? [] : [
      {
        audience: "chat",
        content: [productRuntime.contract("primary"), outputContractFor("primary")].join("\n\n"),
      },
      {
        audience: "agent",
        content: [productRuntime.contract("worker"), outputContractFor("worker")].join("\n\n"),
      },
    ],
    methods,
    artifactRoute,
    stopRun: runStopper.stop,
    skillFolders,
    start: () => {
      scheduler.start();
      warmUp = warmPromptCaches(warmUpController.signal).catch((error: unknown) => console.warn("Prompt cache warm-up failed:", error));
    },
    shutdown: async () => {
      warmUpController.abort();
      await warmUp;
      const results = await Promise.allSettled([
        scheduler.stop(),
        options.plugins.lifecycle.shutdown(),
        nativeTypeScriptExecutor.shutdown(),
      ]);
      journal.close();
      throwRejected(results, "RAgents shutdown failed");
    },
  };
};
