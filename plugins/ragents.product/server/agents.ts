import { statSync } from "node:fs";
import path from "node:path";
import { capabilityNames, handleKey, type CapabilityName } from "@ragents/engine";
import { configFilePath } from "@ragents/host/config-file.js";
import { pluginAsset } from "@ragents/host/plugin-support/plugin-folder.js";
import { handlebarsPrompt } from "@ragents/host/plugin-support/prompt.js";
import type { ProductAgent } from "@ragents/host/ragents/product-runtime.js";

export interface ConfiguredAgent extends ProductAgent {
  model: string;
  thinking?: string;
}

const object = (value: unknown, key: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${key} must be an object`);
  return value as Record<string, unknown>;
};

const text = (value: unknown, key: string): string => {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) throw new Error(`${key} needs a non-empty string without surrounding whitespace`);
  return value;
};

const names = (value: unknown, key: string): string[] => {
  if (!Array.isArray(value)) throw new Error(`${key} must be a list of names`);
  const result = value.map((name: unknown) => text(name, key));
  if (new Set(result).size !== result.length) throw new Error(`${key} contains duplicate names`);
  return result;
};

const promptFile = (value: unknown, key: string) => {
  const name = text(value, key);
  const bundled = /^plugin:([a-z0-9]+(?:[.-][a-z0-9]+)*)\/(.+)$/.exec(name);
  if (name.startsWith("plugin:") && (!bundled || bundled[2]!.split(/[\\/]/).some((part) => !part || part === "." || part === "..")))
    throw new Error(`${key} needs plugin:<plugin-id>/<asset> or a file path`);
  const profile = configFilePath();
  const file = bundled ? pluginAsset(bundled[1]!, bundled[2]!) : path.resolve(profile ? path.dirname(profile) : process.cwd(), name);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`${key}: missing file ${file}`);
  return handlebarsPrompt(key, 0, file).render;
};

const definition = (name: string, value: unknown): ConfiguredAgent => {
  const key = `AGENTS.${name}`;
  if (name !== handleKey(name) || !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name))
    throw new Error(`${key} needs a lowercase actor handle using letters, digits, dash or underscore`);
  const entry = object(value, key);
  const unknown = Object.keys(entry).filter((field) => !["label", "prompt", "promptPath", "suffixPath", "model", "thinking", "tools", "capabilities"].includes(field));
  if (unknown.length) throw new Error(`${key}: unknown keys ${unknown.join(", ")}`);
  const { prompt, promptPath } = entry;
  if (promptPath === undefined ? typeof prompt !== "string" : prompt !== undefined)
    throw new Error(`${key} needs one of prompt (text) or promptPath`);
  const capabilities = entry.capabilities === "*" ? capabilityNames : names(entry.capabilities, `${key}.capabilities`).map((capability) => {
    if (!capabilityNames.includes(capability as CapabilityName)) throw new Error(`${key}.capabilities: unknown capability ${capability}`);
    return capability as CapabilityName;
  });
  return {
    name,
    ...(entry.label === undefined ? {} : { label: text(entry.label, `${key}.label`) }),
    prompt: typeof prompt === "string" ? () => prompt : promptFile(promptPath, `${key}.promptPath`),
    ...(entry.suffixPath === undefined ? {} : { suffix: promptFile(entry.suffixPath, `${key}.suffixPath`) }),
    model: text(entry.model, `${key}.model`),
    ...(entry.thinking === undefined ? {} : { thinking: text(entry.thinking, `${key}.thinking`) }),
    tools: entry.tools === null ? null : names(entry.tools, `${key}.tools`),
    capabilities,
  };
};

export const configuredAgents = (raw: string): readonly ConfiguredAgent[] => {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error("AGENTS must be a JSON object keyed by agent name"); }
  return Object.entries(object(parsed, "AGENTS")).map(([name, value]) => definition(name, value));
};
