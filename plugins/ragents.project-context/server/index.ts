import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
import { sandboxServicesToken } from "@ragents/host/plugin-support/workspace-sandbox-host.js";
import { runtimeProviderToken } from "@ragents/host/ragents/host-services.js";
import { globalChatToken } from "@ragents/host/ragents/global-chat.js";
import { id, operation, type Command } from "../contract.js";
import { fileTools } from "./access.js";
import { descriptors, settingsFrom } from "./config.js";
import { fileAccess, instructionsFor, preload } from "./journal.js";
import { memoryTools, type Send } from "./tools.js";

export const plugin: PluginModule = {
  requires: ["ragents.workspace"],
  create: () => ({
    manifest: { id },
    register(host) {
      host.config(...descriptors);
      const settings = settingsFrom();
      const runtime = host.service(runtimeProviderToken);
      const sandbox = host.service(sandboxServicesToken);
      const send: Send = (runId, request, signal) =>
        sandbox.execute(runId, operation, { request, settings } satisfies Command, { signal });
      const tools = memoryTools(settings, send);
      host.runCondition((runId) => !host.optionalService(globalChatToken)?.isCoordinator(runId));
      host.functions(...tools);
      host.prompts({
        id: id + ".prompt", order: 150,
        requiresTools: [...fileTools, ...tools.map((tool) => tool.name)],
        render: async ({ turn, functions }) => {
          if (!turn) return "";
          const text = await preload(runtime(), send, turn);
          const write = settings.memoryWrite && (functions === "all" || functions?.includes("memory_store"));
          const advice = write ? "Use memory_store for durable facts, corrections and decisions a later run needs. "
            + "Skip what the code or instructions already say. New notes go to a review inbox. Existing notes cannot be edited." : "";
          return [text, advice].filter(Boolean).join("\n\n");
        },
        renderForRun: (_, instructionsOnly, context) =>
          instructionsOnly && context?.turn ? instructionsFor(runtime(), context.turn) : undefined,
      });
      if (settings.onAccess && (settings.instructions || settings.rules)) host.agentRuntime(fileAccess(runtime, send));
    },
  }),
};
