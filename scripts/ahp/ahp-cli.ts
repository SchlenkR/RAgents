import "../../apps/server/src/host-resolution.ts";
import { randomBytes } from "node:crypto";
import { Console } from "node:console";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startAgentHost } from "@ragents/ahp";
import { readPrivateRecord, writePrivateRecord } from "../../apps/server/src/host-record.ts";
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

interface Endpoint {
  readonly port: number;
  readonly token: string;
}

const portOf = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535) throw new Error(`--port needs a port number, not ${value}.`);
  return port;
};

export const ahpArguments = (argv: readonly string[]): EditorArguments & { readonly port?: number } => {
  const options = editorArguments(argv, ["--port"], usage);
  const port = portOf(options.values.get("--port"));
  return { ...options, ...port === undefined ? {} : { port } };
};

const readEndpoint = (file: string): Partial<Endpoint> => {
  const text = readPrivateRecord(file);
  if (text === undefined) return {};
  const { port, token } = JSON.parse(text) as Record<string, unknown>;
  if (!Number.isInteger(port) || typeof token !== "string") throw new Error(`${file} is not valid; delete it to get a new address and token.`);
  return { port: port as number, token };
};

export const main = async (argv = process.argv.slice(2)): Promise<void> => {
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
  const options = ahpArguments(argv);
  if (options.help) { console.error(usage); return; }
  if (options.dataDirectory) setLaunchValue("DATA_DIR", options.dataDirectory);
  applySettings(options.settings);
  const stopped = Promise.withResolvers<void>();
  process.once("SIGINT", () => stopped.resolve());
  process.once("SIGTERM", () => stopped.resolve());
  const backend = await RunBackend.connect(options.profile, options.settings);
  try {
    const dataDirectory = path.join(backend.host.target.dataDirectory, "ahp");
    const file = path.join(dataDirectory, "endpoint.json");
    const known = readEndpoint(file);
    const generated = known.token ?? randomBytes(32).toString("base64url");
    const token = process.env.RAGENTS_AHP_TOKEN || generated;
    const server = await startAgentHost({ backend, dataDirectory, port: options.port ?? known.port ?? 0, token });
    try {
      writePrivateRecord(file, { port: server.port, token: generated } satisfies Endpoint);
      process.stdout.write(`${JSON.stringify({ url: server.url, token })}\n`);
      console.error(`== RAgents agent host at ${server.url}, connected to ${backend.host.address}`);
      await stopped.promise;
    } finally { await server.close(); }
  } finally { await backend.close(); }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (cause: unknown) => { console.error(cause instanceof Error ? cause.message : String(cause)); process.exit(1); });
}
