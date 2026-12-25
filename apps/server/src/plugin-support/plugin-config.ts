import type { PluginConfigDescriptor } from "@ragents/engine";
import { listFromEnvironmentValue } from "../config-file.js";
import { configurationVariable, environmentValue } from "../configuration-variables.js";

export interface DeclaredEnvironment<Key extends string> {
  descriptors: readonly PluginConfigDescriptor[];
  value: (key: Key, fallback: string) => string;
  optional: (key: Key) => string | undefined;
  required: (key: Key) => string;
  list: (key: Key) => readonly string[];
  flag: (key: Key) => boolean;
  positiveNumber: (key: Key, fallback: string) => number;
}

export const declaredEnvironment = <const T extends readonly PluginConfigDescriptor[]>(
  section: string,
  descriptors: T,
): DeclaredEnvironment<T[number]["key"]> => {
  const declared = new Set<string>(descriptors.map((descriptor) => descriptor.key));
  const read = (key: string): string | undefined => {
    if (!declared.has(key)) throw new Error(`${section}.${key} is not declared for this plugin`);
    return environmentValue(section, key);
  };
  return {
    descriptors,
    value: (key, fallback) => read(key) ?? fallback,
    optional: (key) => read(key),
    required: (key) => {
      const value = read(key);
      if (!value) throw new Error(`${section}.${key} is missing in the profile file; the environment variable ${configurationVariable(section, key)} sets it too`);
      return value;
    },
    list: (key) => {
      const value = read(key);
      if (value === undefined || value === "") return [];
      return listFromEnvironmentValue(value) ?? [value];
    },
    flag: (key) => read(key) === "1",
    positiveNumber: (key, fallback) => {
      const value = Number(read(key) ?? fallback);
      if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive number`);
      return value;
    },
  };
};
