import "../../apps/server/src/host-resolution.ts";
import { Console } from "node:console";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { portFrom, runAgentHost } from "@ragents/ahp";
import { applySettings, setLaunchValue } from "../../apps/server/src/configuration-variables.ts";
import { editorArguments, type EditorArguments } from "../editor/editor-host.ts";
import { RunBackend } from "./backend.ts";

const usage = "Usage: ragents ahp [--profile <profile|file>] [--data-dir <folder>] [--port <port>] [--set <plugin>.<KEY>=<value>]...\n"
  + "Serves the Agent Host Protocol over WebSocket on 127.0.0.1, for the Agents window of VS Code. Ends with Ctrl+C or SIGTERM.\n"
  + "RAGENTS_URL selects an existing server; RAGENTS_TOKEN authenticates there. --set gives one profile value for the host\n"
  + "this command starts; it fails when a host already runs.\n"
  + "Clients connect with their own token: RAGENTS_AHP_TOKEN, otherwise one generated at the first start. Port and generated token\n"
  + "are kept in ahp/endpoint.json of the data folder and stay the same; --port chooses another port, 0 a free one.\n"
  + "Once it is ready, stdout carries one JSON line with url and token. Every log goes to stderr.";

export const ahpArguments = (argv: readonly string[]): EditorArguments & { readonly port?: number } => {
  const options = editorArguments(argv, ["--port"], usage);
  const port = portFrom(options.values.get("--port"));
  return { ...options, ...port === undefined ? {} : { port } };
};

export const main = async (argv = process.argv.slice(2)): Promise<void> => {
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
  const options = ahpArguments(argv);
  if (options.help) { console.error(usage); return; }
  if (options.dataDirectory) setLaunchValue("DATA_DIR", options.dataDirectory);
  applySettings(options.settings);
  const backend = await RunBackend.connect(options.profile, options.settings);
  try {
    console.error(`== Connected to ${backend.host.address}`);
    await runAgentHost({ backend, dataDirectory: path.join(backend.host.target.dataDirectory, "ahp"), port: options.port, token: process.env.RAGENTS_AHP_TOKEN });
  } finally { await backend.close(); }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (cause: unknown) => { console.error(cause instanceof Error ? cause.message : String(cause)); process.exit(1); });
}
