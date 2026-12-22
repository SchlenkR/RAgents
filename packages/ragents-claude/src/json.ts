export type JsonObject = Readonly<Record<string, unknown>>;

export const objectFrom = (value: unknown): JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : {};

export const objectsFrom = (value: unknown): readonly JsonObject[] => Array.isArray(value) ? value.map(objectFrom) : [];

export const textFrom = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;

export const textsFrom = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

export const numberFrom = (value: unknown): number => typeof value === "number" ? value : 0;

export const parseObject = (line: string): JsonObject => {
  try {
    return objectFrom(JSON.parse(line));
  } catch {
    return {};
  }
};
