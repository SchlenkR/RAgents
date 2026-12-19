import { fileURLToPath } from "node:url";
import type { Plugin } from "esbuild";
import { buildTailwind } from "../../../apps/server/src/plugin-support/actor-programs/tailwind.ts";

const hostSource = fileURLToPath(new URL("../src", import.meta.url));
export const hostStylesheet = fileURLToPath(new URL("../src/ui/tailwind.css", import.meta.url));
export const frameStylesheet = fileURLToPath(new URL("../../../packages/ui/src/ui/frame.css", import.meta.url));

/** Lets esbuild fixtures import the Tailwind entries by compiling them over the given source directories. */
export const tailwindPlugin = (sources: readonly string[]): Plugin => ({
  name: "tailwind-fixture",
  setup(build) {
    build.onLoad({ filter: /\/(apps\/web|packages\/ui)\/src\/ui\/(tailwind|frame)\.css$/ }, async (args) => ({
      contents: await buildTailwind(args.path === hostStylesheet ? [...new Set([hostSource, ...sources])] : sources, args.path),
      loader: "css",
    }));
  },
});
