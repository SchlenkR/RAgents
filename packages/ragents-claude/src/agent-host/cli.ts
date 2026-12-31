import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { portFrom, runAgentHost } from "@ragents/ahp";
import { ClaudeBackend } from "./backend.ts";

const usage = `Usage: ragents-claude [--claude <program>] [--data-dir <folder>] [--port <port>]
Shows the Claude Code installed on this computer in the Agents window of VS Code. Ends with Ctrl+C or SIGTERM.
Claude Code runs unchanged with your own login and settings; log in by running claude in a terminal.
Clients connect with a token: RAGENTS_CLAUDE_TOKEN, otherwise one generated at the first start. Port and generated token
are kept in endpoint.json of the data folder and stay the same; --port chooses another port, 0 a free one.
To share a session with the Claude Code panel of VS Code, set claudeCode.claudeProcessWrapper there to claude-relay in the data folder.
Once it is ready, stdout carries one JSON line with url and token. Every log goes to stderr.`;

const main = async (): Promise<void> => {
  const { values } = parseArgs({ options: { claude: { type: "string" }, "data-dir": { type: "string" }, port: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) { console.error(usage); return; }
  const port = portFrom(values.port);
  const dataDirectory = path.resolve(values["data-dir"] ?? path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "ragents-claude"));
  const token = process.env.RAGENTS_CLAUDE_TOKEN;
  const backend = await ClaudeBackend.start({ homeFolder: homedir(), dataDirectory, ...values.claude === undefined ? {} : { claudePath: values.claude } });
  if (backend.launcher !== undefined) console.error(`== Editors share their sessions through ${backend.launcher}`);
  try {
    await runAgentHost({ backend, dataDirectory, ...port === undefined ? {} : { port }, ...token ? { token } : {} });
  } finally { await backend.close(); }
};

main().then(() => process.exit(0), (cause: unknown) => { console.error(cause instanceof Error ? cause.message : String(cause)); process.exit(1); });
