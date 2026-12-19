import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const uiDirectory = fileURLToPath(new URL("../../../../../packages/ui/src/", import.meta.url));
export const frameStylesheet = path.join(uiDirectory, "ui/frame.css");

export type TailwindSource = string | { base: string; pattern: string };

/** Compiles the frame stylesheet against the host components plus the given sources; a plain string scans a whole directory. */
export const buildTailwind = async (sources: readonly TailwindSource[], entry = frameStylesheet): Promise<string> => {
  const { compile } = await import("@tailwindcss/node");
  const { Scanner } = await import("@tailwindcss/oxide");
  const css = await readFile(entry, "utf8");
  const compiler = await compile(css, { base: path.dirname(entry), onDependency: () => {} });
  const scanner = new Scanner({ sources: [
    ...compiler.sources,
    ...[uiDirectory, ...sources].map((source) => typeof source === "string" ? { base: source, pattern: "**/*", negated: false } : { ...source, negated: false }),
  ] });
  return compiler.build(scanner.scan());
};
