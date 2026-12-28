#!/usr/bin/env node
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The program needs no host, only the TypeScript loader that the host brings along.
const { resolve } = createRequire(new URL("../../apps/server/package.json", import.meta.url));
const { register } = await import(pathToFileURL(resolve("tsx/esm/api")).href);
register({ tsconfig: false });

try {
  const { main } = await import("../browser-control/browser-control.ts");
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`browser-control: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
