import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { relayFolder } from "./protocol.ts";

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** Writes the program that an editor starts instead of Claude Code. It has no extension, because VS Code would run a script file with its own Node.js. */
export const writeLauncher = async (dataDirectory: string): Promise<string> => {
  const file = path.join(dataDirectory, "claude-relay");
  const [node, main, folder] = [process.execPath, fileURLToPath(new URL("main.ts", import.meta.url)), relayFolder(dataDirectory)].map(quoted);
  await mkdir(relayFolder(dataDirectory), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.tmp`, `#!/bin/sh
# Written by ragents-claude at every start.
if [ -x ${node} ] && [ -r ${main} ]; then exec ${node} --disable-warning=ExperimentalWarning ${main} ${folder} "$@"; fi
echo "The relay of ragents-claude is missing, so the Agents window cannot share this session." >&2
exec "$@"
`);
  await chmod(`${file}.tmp`, 0o755);
  await rename(`${file}.tmp`, file);
  return file;
};
