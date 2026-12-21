import type { RAgentsPlugin } from "@ragents/engine";
import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
import { searxngConfig, searxngConfigDescriptors } from "./config.js";
import { searxngFunctions } from "./functions.js";

const searxngPlugin: RAgentsPlugin = {
  manifest: { id: "ragents.searxng" },
  register: (host) => {
    host.config(...searxngConfigDescriptors);
    const config = searxngConfig();
    host.lifecycle({
      id: "ragents.searxng",
      initialize: () => console.log(`Web search: web_search and news_search use the SearXNG instance at ${config.baseUrl}`),
    });
    host.functions(...searxngFunctions(config));
  },
};

export const plugin: PluginModule = { create: () => searxngPlugin };
