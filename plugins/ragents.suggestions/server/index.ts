import { implement, type RAgentsPlugin } from "@ragents/engine";
import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import { pluginAsset } from "@ragents/host/plugin-support/plugin-folder.js";
import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
import { handlebarsPrompt } from "@ragents/host/plugin-support/prompt.js";
import { runReadGuardToken, runtimeProviderToken } from "@ragents/host/ragents/host-services.js";
import { MAX_SUGGESTIONS, suggestionsContracts } from "../contract.js";
import { currentSuggestions } from "./current.js";
import { createSuggestTool, SUGGEST_REPLIES } from "./suggest-tool.js";

const config = declaredEnvironment("ragents.suggestions", [{ key: "SUGGESTIONS_MAX_COUNT", source: "environment" }]);

const suggestionsPlugin: RAgentsPlugin = {
  manifest: { id: "ragents.suggestions" },
  register: (host) => {
    host.config(...config.descriptors);
    const maxCount = Number(config.value("SUGGESTIONS_MAX_COUNT", String(MAX_SUGGESTIONS)));
    if (!Number.isInteger(maxCount) || maxCount < 1 || maxCount > MAX_SUGGESTIONS) {
      throw new Error(`SUGGESTIONS_MAX_COUNT must be an integer from 1 to ${MAX_SUGGESTIONS}.`);
    }
    host.functions(createSuggestTool(maxCount));
    host.prompts(handlebarsPrompt("ragents.suggestions.prompt", 481, pluginAsset("ragents.suggestions", "suggestions.hbs"), { maxCount }));
    host.clientConfig({ hiddenToolNames: [SUGGEST_REPLIES] });
    const runtime = host.service(runtimeProviderToken);
    const ensureReadable = host.service(runReadGuardToken);
    host.methods(implement(suggestionsContracts.current, ({ runId }, { access }) => {
      ensureReadable(access, runId);
      return { suggestions: currentSuggestions(runtime(), runId).slice(0, maxCount) };
    }));
  },
};

export const plugin: PluginModule = { create: () => suggestionsPlugin };
