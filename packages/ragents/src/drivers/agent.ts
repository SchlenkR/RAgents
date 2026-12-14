import { compactionOf, ModelRuntime } from "@ragents/agent";
import { getSupportedThinkingLevels } from "@ragents/ai";

import { thinkingLevels, type ThinkingLevel } from "../domain/driver.ts";
import type { CatalogModel } from "../agents/catalog.ts";
import { AgentRuntimeManager, type AgentRuntimeManagerOptions } from "./agent-runtime.ts";
import type { AgentDriver, TurnRequest } from "./types.ts";

export type {
    AgentRuntimeContext,
    AgentRuntimeDiagnostic,
    AgentRuntimeManagerOptions,
} from "./agent-runtime.ts";
export { AgentRuntimeManager } from "./agent-runtime.ts";
export { agentHookOf, type AgentHook } from "./agent-hooks.ts";
export {
    createSkillPreload,
    skillPreloadHookName,
    type SkillPreload,
    type SkillPreloadConfiguration,
    type SkillPreloadOptions,
    type SkillCatalogEntry,
    type SkillSelectionRequest,
    type SkillSelector,
} from "./skill-preload.ts";

export type AgentLoopDriverOptions = Omit<AgentRuntimeManagerOptions, "modelRuntime"> & {
    modelRuntime?: ModelRuntime | Promise<ModelRuntime>;
};

/** The driver of LLM actors: the agent loop on the model context the journal holds. */
export class AgentLoopDriver implements AgentDriver<"agent"> {
    readonly kind = "agent" as const;
    readonly supportsPlainLlm = true;
    readonly #modelRuntime: Promise<ModelRuntime>;
    readonly #runtimeManager: AgentRuntimeManager;

    constructor(options: AgentLoopDriverOptions = {}) {
        this.#modelRuntime = Promise.resolve(options.modelRuntime ?? ModelRuntime.create());
        this.#runtimeManager = new AgentRuntimeManager({ ...options, modelRuntime: this.#modelRuntime });
    }

    async catalog(): Promise<CatalogModel[]> {
        const modelRuntime = await this.#modelRuntime;

        return modelRuntime.getModels().map((entry) => ({
            driver: "agent" as const,
            provider: entry.provider,
            model: entry.id,
            label: `${entry.provider}/${entry.id}`,
            thinking: getSupportedThinkingLevels(entry),
        }));
    }

    async inputCapabilities(provider: string, modelId: string): Promise<readonly string[]> {
        const model = (await this.#modelRuntime).getModel(provider, modelId);
        if (!model) throw new Error(`The model ${provider}/${modelId} is not configured.`);
        return model.input;
    }

    async contextLimits(provider: string, modelId: string) {
        const model = (await this.#modelRuntime).getModel(provider, modelId);
        if (!model) throw new Error(`The model ${provider}/${modelId} is not configured.`);
        return { contextWindow: model.contextWindow, compactionThreshold: compactionOf(model).values.threshold };
    }

    async thinkingCapabilities(provider: string, modelId: string): Promise<readonly ThinkingLevel[]> {
        const model = (await this.#modelRuntime).getModel(provider, modelId);
        if (!model) throw new Error(`The model ${provider}/${modelId} is not configured.`);
        const supported = getSupportedThinkingLevels(model);
        return thinkingLevels.filter((level) => supported.includes(level));
    }

    runTurn(request: TurnRequest<"agent">, signal: AbortSignal) {
        return this.#runtimeManager.runTurn(request, signal);
    }

    warmUp(request: TurnRequest<"agent">, signal: AbortSignal) {
        return this.#runtimeManager.warmUp(request, signal);
    }

    disposeAgent(runId: string, agentId: string) {
        return this.#runtimeManager.disposeAgent(runId, agentId);
    }

    reviveAgent(runId: string, agentId: string) {
        this.#runtimeManager.reviveAgent(runId, agentId);
    }

    haltRun(runId: string) {
        return this.#runtimeManager.haltRun(runId);
    }

    waitForRunSettlement(runId: string) {
        return this.#runtimeManager.waitForRunSettlement(runId);
    }

    disposeRun(runId: string) {
        return this.#runtimeManager.disposeRun(runId);
    }

    shutdown() {
        return this.#runtimeManager.shutdown();
    }
}
