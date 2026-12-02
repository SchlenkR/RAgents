import type { ChatDisplayPolicy } from "@ragents/web/PluginRegistry";

export const overseerChatStorageKeyPrefix = "ragents.overseer.chat-steps";

export const overseerChatDisplayPolicy: ChatDisplayPolicy = {
  modes: { primary: "grouped", agents: "grouped" },
  stepsVisible: true,
  stepsExpandable: true,
  selectable: true,
};
