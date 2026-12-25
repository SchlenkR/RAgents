import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import { configuredModelAliases } from "@ragents/host/plugin-support/model-aliases.js";
import { configuredModelProviders } from "@ragents/host/plugin-support/model-providers.js";
import { PROCESS_SANDBOX_DEFAULT_NETWORK } from "@ragents/host/plugin-support/process-sandbox.js";
import { isWorkspaceAccessLevel, type WorkspaceAccessLevel } from "../contract.js";

export const workspaceConfigDescriptors = [
  { key: "PROCESS_SANDBOX", source: "environment" },
  { key: "PROCESS_SANDBOX_NETWORK", source: "environment" },
  { key: "WORKSTATION_ACCESS_DEFAULT", source: "environment" },
  { key: "AUTO_ACCESS_MODEL", source: "environment" },
  { key: "AUTO_ACCESS_LIMITS", source: "environment" },
  { key: "AUTO_ACCESS_ENVIRONMENT", source: "environment" },
  { key: "RAGENTS_BASH", source: "environment" },
  { key: "RAGENTS_RG", source: "environment" },
  { key: "RAGENTS_BASH_TIMEOUT_SECONDS", source: "environment" },
] as const;

const env = declaredEnvironment("ragents.workspace", workspaceConfigDescriptors);
const hostEnv = declaredEnvironment("host", [{ key: "RAGENTS_BASH_TIMEOUT_SECONDS", source: "environment" }]);

export interface ProcessSandboxSetting {
  readonly mode: "on" | "auto" | "off";
  readonly enabled: boolean;
  readonly network: readonly string[];
}

export const PROCESS_SANDBOX_OFF = 'PROCESS_SANDBOX: "off" in the ragents.workspace section (administrator runs only)';

export const processSandboxSetting = (): ProcessSandboxSetting => {
  const mode = env.optional("PROCESS_SANDBOX") ?? "auto";
  if (mode !== "on" && mode !== "off" && mode !== "auto") {
    throw new Error(`PROCESS_SANDBOX in the ragents.workspace section is "on", "auto" or "off", not "${mode}"`);
  }
  const network = env.optional("PROCESS_SANDBOX_NETWORK") === undefined
    ? PROCESS_SANDBOX_DEFAULT_NETWORK
    : env.list("PROCESS_SANDBOX_NETWORK");
  return { mode, enabled: mode === "on", network };
};

export const workstationAccessDefault = (): WorkspaceAccessLevel => {
  const level = env.optional("WORKSTATION_ACCESS_DEFAULT") ?? "strict";
  if (!isWorkspaceAccessLevel(level)) {
    throw new Error(`WORKSTATION_ACCESS_DEFAULT in the ragents.workspace section is "strict", "auto" or "full", not "${level}"`);
  }
  if (level === "auto" && !env.optional("AUTO_ACCESS_MODEL")) {
    throw new Error('WORKSTATION_ACCESS_DEFAULT: "auto" in the ragents.workspace section needs AUTO_ACCESS_MODEL, the model that checks the calls');
  }
  return level;
};

/** What the check knows about the machine when the profile does not say it. */
const DEFAULT_AUTO_ACCESS_ENVIRONMENT = [
  "Developer workstation with project repositories. Files in the project and local processes belong to the user.",
  "Remote git, the pull request and ticket system, pipelines, package feeds, registries and every server or database with a host name are shared with the team.",
  "Hosts and contexts named prod or production are live systems; staging and test hosts are shared.",
];

/** A call stops when the model gives its effect at least `consequential` and the user's request less than `requested`. */
export interface AutoAccessLimits {
  readonly consequential: number;
  readonly requested: number;
}

/** Measured with a small decision model; a model with other probabilities needs its own limits. */
const DEFAULT_AUTO_ACCESS_LIMITS: AutoAccessLimits = { consequential: 0.2, requested: 0.9 };

const autoAccessLimits = (): AutoAccessLimits => {
  const value = env.optional("AUTO_ACCESS_LIMITS");
  if (!value) return DEFAULT_AUTO_ACCESS_LIMITS;
  const invalid = new Error(`AUTO_ACCESS_LIMITS in the ragents.workspace section is { consequential, requested } with numbers above 0 and at most 1, not ${value}`);
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw invalid; }
  const { consequential, requested, ...rest } = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const limit = (entry: unknown): entry is number => typeof entry === "number" && entry > 0 && entry <= 1;
  if (!limit(consequential) || !limit(requested) || Object.keys(rest).length > 0) throw invalid;
  return { consequential, requested };
};

export interface AutoAccessSetting {
  readonly model: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly limits: AutoAccessLimits;
  readonly environment: readonly string[];
}

const checkModelOf = (reference: string): { readonly providerId: string; readonly model: string } => {
  const alias = configuredModelAliases().find((entry) => entry.alias === reference);
  if (alias) return { providerId: alias.upstream, model: alias.model };
  const separator = reference.indexOf("/");
  const model = reference.slice(separator + 1);
  if (separator < 1 || !model) throw new Error(`AUTO_ACCESS_MODEL in the ragents.workspace section is an alias from MODEL_ALIASES or "<provider>/<model>", not "${reference}"`);
  return { providerId: reference.slice(0, separator), model };
};

/** The model that checks the calls of runs with auto access; without it nobody can choose that level. */
export const autoAccessSetting = (): AutoAccessSetting | undefined => {
  const reference = env.optional("AUTO_ACCESS_MODEL");
  if (!reference) {
    const orphan = (["AUTO_ACCESS_ENVIRONMENT", "AUTO_ACCESS_LIMITS"] as const).find((key) => env.optional(key) !== undefined);
    if (orphan) throw new Error(`${orphan} in the ragents.workspace section needs AUTO_ACCESS_MODEL`);
    return undefined;
  }
  const { providerId, model } = checkModelOf(reference);
  const provider = configuredModelProviders().find((entry) => entry.id === providerId);
  if (!provider) throw new Error(`AUTO_ACCESS_MODEL names the provider "${providerId}", which MODEL_PROVIDERS does not have`);
  const environment = env.list("AUTO_ACCESS_ENVIRONMENT").map((line) => line.trim()).filter(Boolean);
  return { model, baseUrl: provider.baseUrl, apiKey: provider.apiKey, limits: autoAccessLimits(), environment: environment.length > 0 ? environment : DEFAULT_AUTO_ACCESS_ENVIRONMENT };
};

/** The bash with which the executor of this server starts the bash tool; on Windows the VS Code extension sets it for its local host. */
export const bashSetting = (): string | undefined => env.optional("RAGENTS_BASH") || undefined;

/** The rg that the executor of this server puts at the front of the bash PATH; the VS Code extension sets it for its local host. */
export const rgSetting = (): string | undefined => env.optional("RAGENTS_RG") || undefined;

/** The bash timeout in seconds for calls without their own, here or in the host section; the server rejects more than the largest a call may name at startup. */
export const bashTimeoutSetting = (): number | undefined => {
  const source = [env, hostEnv].find((section) => section.optional("RAGENTS_BASH_TIMEOUT_SECONDS"));
  return source?.positiveNumber("RAGENTS_BASH_TIMEOUT_SECONDS", "");
};
