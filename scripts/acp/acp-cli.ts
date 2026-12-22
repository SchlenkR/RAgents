import "../../apps/server/src/host-resolution.ts";
import { Console } from "node:console";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { AgentSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";
import { applySettings, setLaunchValue } from "../../apps/server/src/configuration-variables.ts";
import { editorArguments, type EditorArguments } from "../editor/editor-host.ts";
import { EditorAgent } from "./agent.ts";

const usage = "Usage: ragents acp [--profile <profile|file>] [--data-dir <folder>] [--set <plugin>.<KEY>=<value>]...\n"
  + "Serves Agent Client Protocol v1 over stdio. RAGENTS_URL selects an existing server; RAGENTS_TOKEN authenticates.\n"
  + "DATA_DIR overrides the profile data folder. --set gives one profile value for the host this command starts;\n"
  + "it fails when a host already runs. Every log goes to stderr; stdout is reserved for ACP.";

export const acpArguments = (argv: readonly string[]): EditorArguments => editorArguments(argv, [], usage);

export const main = async (argv = process.argv.slice(2)): Promise<void> => {
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
  const options = acpArguments(argv);
  if (options.help) { console.error(usage); return; }
  if (options.dataDirectory) setLaunchValue("DATA_DIR", options.dataDirectory);
  applySettings(options.settings);
  let agent: EditorAgent | undefined;
  const connection = new AgentSideConnection((connection) => agent = new EditorAgent(connection, options.profile, options.settings),
    ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>));
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => stopping ??= (async () => { await agent?.close(); })();
  const onSignal = (): void => { void stop().then(() => process.exit(0), (cause) => { console.error(cause); process.exit(1); }); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try { await connection.closed; await stop(); }
  finally { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((cause: unknown) => { console.error(cause instanceof Error ? cause.message : String(cause)); process.exitCode = 1; });
}
