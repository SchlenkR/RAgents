// Check profile of the runner scripts/remote-workspace: three users with personal tokens, models from its script model.
import { env, type ProfileUser, type RAgentsConfig } from "../../apps/server/src/config-definition.js";

const operatorRights = [
  "runs.read",
  "runs.write",
  "runs.create",
  "runs.inspect",
  "runs.trace",
  "runs.delete",
  "ragents.processes.read",
] as const;

export const users = [
  {
    id: "alice",
    label: "Alice",
    password: env("REMOTE_CHECK_ALICE_PASSWORD"),
    token: env("REMOTE_CHECK_ALICE_TOKEN"),
    rights: operatorRights,
  },
  {
    id: "bob",
    label: "Bob",
    password: env("REMOTE_CHECK_BOB_PASSWORD"),
    token: env("REMOTE_CHECK_BOB_TOKEN"),
    rights: operatorRights,
  },
  {
    id: "admin",
    label: "Admin",
    password: env("REMOTE_CHECK_ADMIN_PASSWORD"),
    token: env("REMOTE_CHECK_ADMIN_TOKEN"),
    rights: ["*"],
  },
] as const satisfies readonly ProfileUser[];

export const config = {
  host: {
    PRODUCT_PROFILE: "remote-check",
    PRODUCT_ID: "ragents-remote-check",
    PRODUCT_TITLE: "RAgents check run",
    PLUGINS: [
      "ragents.orchestration",
      "ragents.workspace",
      "ragents.product",
      "ragents.processes",
      "ragents.documents",
      "ragents.ask",
      "ragents.actor-programs",
      "ragents.lsp-typescript",
    ],
  },

  "ragents.product": {
    AGENT_PROVIDER: "relay",
    RELAY_URL: env("REMOTE_CHECK_MODEL_URL"),
    RELAY_TOKEN: env("REMOTE_CHECK_MODEL_TOKEN"),
    DEFAULT_AGENT: "coordinator",
    AGENTS: {
      coordinator: { label: "Coordinator", promptPath: "plugin:ragents.product/preamble.hbs", tools: null, model: "script", thinking: "off", capabilities: "*" },
      relay: { label: "Relay", prompt: "", tools: null, model: "script", thinking: "off", capabilities: "*" },
      standard: { label: "Standard", prompt: "", tools: null, model: "script", thinking: "off", capabilities: "*" },
    },
  },
} as const satisfies RAgentsConfig;
