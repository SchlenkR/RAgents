import type { WebPlugin } from "@ragents/web/PluginRegistry";
import { rpc } from "@ragents/web/rpc";
import { suggestionsContracts } from "../contract";

const id = "ragents.suggestions";

export const webPlugin: WebPlugin = {
  id,
  activate: ({ hiddenToolNames }) => {
    if (!Array.isArray(hiddenToolNames) || !hiddenToolNames.every((name) => typeof name === "string")) {
      throw new Error(`${id} requires a list of hidden tool names`);
    }
    return {
      id,
      chatSuggestions: {
        hiddenToolNames,
        read: async (runId, signal) => (await rpc.call(suggestionsContracts.current, { runId }, { signal })).suggestions,
      },
    };
  },
};
