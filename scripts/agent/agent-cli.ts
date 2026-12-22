// The hook resolves @ragents/* also for a profile file outside the host; in the package there is no node_modules there.
import "../../apps/server/src/host-resolution.ts";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { coreContracts } from "../../apps/server/src/api/contracts.ts";
import { applySettings, distinctSettings, parseSetting, type ConfigurationSetting } from "../../apps/server/src/configuration-variables.ts";
import { processAlive as alive } from "../../packages/ragents/src/runtime/owner-lock.ts";
import { discoverHosts } from "../../apps/server/src/host-registry.ts";
import { hostPidAt, hostRecordFile, readHostRecord, removeHostRecord } from "../../apps/server/src/host-record.ts";
import { callerDirectory, type ProfileTarget } from "../../apps/server/src/profile-target.ts";
import { RpcError, type RpcClient } from "@ragents/rpc-client";
import type { Action, RunShareAccess, RunSharing, RunView, Turn, TurnToolCall } from "../../packages/ragents/src/domain/model.ts";
import { runContracts } from "../../packages/ragents/src/http/contracts.ts";
import { askPayloadOf, ASK_PLUGIN_ID } from "../../plugins/ragents.ask/ask-payload.ts";
import { WORKSPACE_ACCESS_OPTION_ID, WORKSPACE_BINDING_OPTION_ID, WORKSPACE_CLIENT_ID_PATTERN, isWorkspaceAccessLevel, type WorkspaceAccessLevel, type WorkspaceBindingPresentation } from "../../plugins/ragents.workspace/contract.ts";
import { interruptPrimaryTurn, stopWholeRun } from "./turn-control.ts";
import { DEFAULT_PROFILE, LOGIN_REQUIRED, addressOf, defaultProfile, delay, ensureHost, healthy, hostClient as client, loadProfile, note, withLoginHint } from "./host.ts";
export { addressOf, defaultProfile, loadProfile, LOGIN_REQUIRED, withLoginHint } from "./host.ts";
import { journalLines, questionLine, readJournal, RUN_ID_PATTERN, type JournalEvent } from "./journal.ts";
import { callCommand, type CallCommand } from "./call.ts";

const HOST_STOP_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 400;
const CHAT_READY_TIMEOUT_MS = 60_000;
export const usage = (): string => `Usage: ragents <command> [arguments]

  hosts [--json]
      List local RAgents hosts and their running turn counts.
  call <method> [<json-params>|-] [--profile <p>] [--raw]
      Call one method of the running host. Params default to {}; - reads a JSON object from
      stdin. Print the result as pretty JSON, or one line with --raw. Errors go to stderr.
  call --list [--profile <p>]
      List the host's methods with their one-line descriptions (runs.read and runs.inspect).
  acp [--profile <p>] [--data-dir <folder>] [--set <plugin>.<KEY>=<value>]...
      Serve Agent Client Protocol v1 over stdio for an editor. Logs go to stderr.
  ahp [--profile <p>] [--data-dir <folder>] [--port <port>] [--set <plugin>.<KEY>=<value>]...
      Serve the Agent Host Protocol over WebSocket on 127.0.0.1 for the Agents window of VS Code.
      Print one JSON line with url and token once it is ready. Logs go to stderr.
  run [<folder>] "<task>" [--profile <p>] [--agent <name>] [--entry <template>] [--parameters <json>] [--workstation <id>] [--access <strict|auto|full>] [--json]
      [--set <plugin>.<KEY>=<value>]... [--share <user>[:read|:write]]... [--share-all <read|write>]
      Starts the profile's host if none is running, creates a run with a path binding to the
      folder, sends the task and waits until the turn ends. A single value is always the task:
      without <folder>, run chooses no binding; the default of the profile or of the template
      applies. If the template fixes the binding, a <folder> is an error. With --workstation the
      folder is on the workstation with this id that is registered with the host
      (pnpm workspace-client <server-url> <folder> --id <id>) instead of on the server; without
      it, run aborts, and without <folder> there is no --workstation. --share shares the new run
      with a user of the profile (repeatable, read without a level), --share-all with every
      user; a refusal aborts before the task is sent. --parameters (needs --entry) is the JSON
      object of the template's parameters by name; the host refuses missing, unknown or wrongly
      typed ones before the run changes. Access defaults to strict unless the profile sets another
      level for workstation folders or a template fixes it. Auto and full access require server
      permission on the server and local confirmation on a workstation; auto also needs the
      profile's AUTO_ACCESS_MODEL. --set (repeatable) gives one profile value for the host this
      command starts, for example --set lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=src/Main.sln; it
      beats the environment and the profile file, and host.<KEY> names the host section. If a
      host already runs, run aborts before it creates a run. Secrets go into the environment.
  send <run> "<text>" [--profile <p>] [--json]
      Follow-up message in the same run, same waiting. In a stopped run it continues the run: the
      primary actor gets what waited together with the text in one turn.
  journal <run> [--profile <p>] [--json] [--tools]
      Read the run's history compactly: from the profile's data folder, with RAGENTS_URL from the
      server (there with the permission runs.inspect).
  stop <run> [--profile <p>]      stop all run work; turns and external work end, every actor
                                  stays active, and send continues with the waiting inputs
  stop <run> --turn [--profile <p>]
      Interrupt only the running turn of the primary actor; the run stays active
  stop --host [--profile <p>]     stop the remembered host
  script <run> [--profile <p>] [--json]
      List the run scripts of the profile and whether each can start in the running run; --json
      adds the parameters each one declares.
  script <run> <entry> [--parameters <json>] [--profile <p>] [--json]
      Start the run script inside the run, as its owner; prints its actor and which start of it
      this is. --parameters is the JSON object of the script's parameters by name; the host
      refuses missing, unknown or wrongly typed ones. Only a script whose RUN.md sets
      embeddable: true joins a running run.
  share <run> [--profile <p>] [--json]
      Print whom the run is shared with, one line per target; for its owner or runs.read.all.
  share <run> [<user>[:read|:write]...] [--all <read|write>] [--none] [--profile <p>] [--json]
      Replace the run's sharing: the named users (read without a level) and, with --all, every
      user of the profile; --none shares it with nobody. Only with sign-in.
  plugin build <folder...> [--out <o>] [--watch] [--no-typecheck]
      Build plugin source folders into bundles; details with plugin --help.

<p> is a profile name next to the host or the path to a ragents.config.<profile>.ts anywhere;
without --profile, RAGENTS_PROFILE applies, otherwise ${DEFAULT_PROFILE}. Exit code:
0 done, 2 cancelled, 1 failed or connection problem. For run and send, the last line on stdout
is "run: <id>". run and send follow the turn through the server (channel ragents.run and
ragents.runs.view), also on another machine; the server shows tool lines only with
runs.inspect, --json returns the same steps as JSON. Every question of the agent is a line
"? [<header>] <question> Options: ..."; the turn ends with them, and one send answers them. If the connection breaks, the
command ends with 1 and the cause. The address comes from <data folder>/host.json, otherwise from RAGENTS_URL, otherwise from
host.PORT and host.BIND_ADDRESS of the profile; RAGENTS_TOKEN is sent as a bearer token if the profile requires
sign-in. A host started this way does not build the UI - an agent does not need it; ragents
start <profile> starts it with the UI.`;

type ScriptParameterValues = Readonly<Record<string, unknown>>;

export type AgentCommand =
  | CallCommand
  | { readonly kind: "run"; readonly agent?: string; readonly profile: string; readonly folder: string | undefined; readonly text: string; readonly entry: string | undefined; readonly json: boolean; readonly parameters?: ScriptParameterValues; readonly workstation?: string; readonly sharing?: RunSharing; readonly access?: WorkspaceAccessLevel; readonly settings?: readonly ConfigurationSetting[] }
  | { readonly kind: "send"; readonly profile: string; readonly runId: string; readonly text: string; readonly json: boolean }
  | { readonly kind: "journal"; readonly profile: string; readonly runId: string; readonly json: boolean; readonly tools: boolean }
  | { readonly kind: "stop-turn"; readonly profile: string; readonly runId: string }
  | { readonly kind: "stop-run"; readonly profile: string; readonly runId: string }
  | { readonly kind: "stop-host"; readonly profile: string }
  | { readonly kind: "script"; readonly profile: string; readonly runId: string; readonly entry: string | undefined; readonly parameters: ScriptParameterValues | undefined; readonly json: boolean }
  | { readonly kind: "share"; readonly profile: string; readonly runId: string; readonly sharing: RunSharing | undefined; readonly json: boolean };

interface Flags {
  readonly agent: string | undefined;
  readonly profile: string;
  readonly entry: string | undefined;
  readonly workstation: string | undefined;
  readonly access: string | undefined;
  readonly parameters: string | undefined;
  readonly shares: readonly string[];
  readonly settings: readonly ConfigurationSetting[];
  readonly shareAll: string | undefined;
  readonly all: string | undefined;
  readonly json: boolean;
  readonly tools: boolean;
  readonly host: boolean;
  readonly turn: boolean;
  readonly none: boolean;
  readonly raw: boolean;
  readonly list: boolean;
  readonly positional: readonly string[];
}

const VALUE_FLAGS = new Set(["--profile", "--agent", "--entry", "--workstation", "--access", "--parameters", "--share", "--share-all", "--all", "--set"]);

const scan = (argv: readonly string[], allowed: readonly string[]): Flags => {
  const positional: string[] = [];
  const values = new Map<string, string>();
  const shares: string[] = [];
  const settings: ConfigurationSetting[] = [];
  const switches = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (!argument.startsWith("--")) {
      positional.push(argument);
      continue;
    }
    if (!allowed.includes(argument)) throw new Error(`Unknown argument: ${argument}\n\n${usage()}`);
    if (!VALUE_FLAGS.has(argument)) {
      switches.add(argument);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${argument} needs a value.`);
    if (argument === "--share") shares.push(value);
    else if (argument === "--set") settings.push(parseSetting(value));
    else values.set(argument, value);
    index += 1;
  }
  return {
    profile: values.get("--profile") ?? defaultProfile(),
    entry: values.get("--entry"),
    agent: values.get("--agent"),
    workstation: values.get("--workstation"),
    access: values.get("--access"),
    parameters: values.get("--parameters"),
    shares,
    settings: distinctSettings(settings, {}),
    shareAll: values.get("--share-all"),
    all: values.get("--all"),
    json: switches.has("--json"),
    tools: switches.has("--tools"),
    host: switches.has("--host"),
    turn: switches.has("--turn"),
    none: switches.has("--none"),
    raw: switches.has("--raw"),
    list: switches.has("--list"),
    positional,
  };
};

const shareAccessOf = (value: string, flag: string): RunShareAccess => {
  if (value !== "read" && value !== "write") throw new Error(`${flag} takes read or write, not ${value}.`);
  return value;
};

/** <user>[:read|:write]; without a level the user reads. */
export const parseShareSpec = (spec: string): RunSharing["users"][number] => {
  const leveled = /^(.*):(read|write)$/.exec(spec);
  const userId = leveled ? leveled[1]! : spec;
  if (!userId.trim()) throw new Error(`Invalid share: ${spec} (expected <user>[:read|:write]).`);
  return { userId, access: leveled ? shareAccessOf(leveled[2]!, spec) : "read" };
};

const sharingOf = (specs: readonly string[], everyone: string | undefined, flag: string): RunSharing =>
  ({ everyone: everyone === undefined ? null : shareAccessOf(everyone, flag), users: specs.map(parseShareSpec) });

export const parseArguments = (argv: readonly string[]): AgentCommand => {
  const [command, ...rest] = argv;
  if (command === "call") {
    const flags = scan(rest, ["--profile", "--raw", "--list"]);
    if (flags.list) {
      if (flags.positional.length || flags.raw) throw new Error("call --list takes no method, params or --raw.");
      return { kind: "call-list", profile: flags.profile };
    }
    const [method, params = "{}", ...extra] = flags.positional;
    if (!method || extra.length) throw new Error("call needs <method> and at most one JSON params value (or - for stdin).");
    return { kind: "call", profile: flags.profile, method, params, raw: flags.raw };
  }
  if (command === "run") {
    const flags = scan(rest, ["--profile", "--agent", "--entry", "--parameters", "--workstation", "--access", "--json", "--share", "--share-all", "--set"]);
    if (flags.positional.length > 2) throw new Error(`run takes at most two values, not ${flags.positional.length}.`);
    const [folder, text] = flags.positional.length === 2 ? flags.positional : [undefined, flags.positional[0]];
    if (!text) throw new Error(`run needs "<task>", optionally preceded by <folder>.\n\n${usage()}`);
    if (folder === "") throw new Error("run needs a non-empty <folder> or only the task.");
    if (flags.workstation !== undefined && folder === undefined) throw new Error("--workstation needs <folder>, the path on the workstation.");
    if (flags.workstation !== undefined && !WORKSPACE_CLIENT_ID_PATTERN.test(flags.workstation)) {
      throw new Error(`Invalid workstation id: ${flags.workstation} (8 to 64 characters from letters, digits, _ and -).`);
    }
    if (flags.parameters !== undefined && flags.entry === undefined) throw new Error("--parameters needs --entry, the template it starts.");
    if (flags.access !== undefined && !isWorkspaceAccessLevel(flags.access)) throw new Error(`--access takes strict, auto or full, not ${flags.access}.`);
    const shared = flags.shares.length > 0 || flags.shareAll !== undefined;
    return { kind: "run", profile: flags.profile, folder, text, entry: flags.entry, json: flags.json,
      ...(flags.agent !== undefined ? { agent: flags.agent } : {}),
      ...(flags.parameters !== undefined ? { parameters: parsedParameters(flags.parameters) } : {}),
      ...(flags.workstation ? { workstation: flags.workstation } : {}),
      ...(flags.access ? { access: flags.access } : {}),
      ...(flags.settings.length > 0 ? { settings: flags.settings } : {}),
      ...(shared ? { sharing: sharingOf(flags.shares, flags.shareAll, "--share-all") } : {}) };
  }
  if (command === "send") {
    const flags = scan(rest, ["--profile", "--json"]);
    const [runId, text, ...extra] = flags.positional;
    if (!runId || !text) throw new Error(`send needs <run> and "<text>".\n\n${usage()}`);
    if (extra.length > 0) throw new Error(`send takes exactly two values, not ${flags.positional.length}.`);
    if (!RUN_ID_PATTERN.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    return { kind: "send", profile: flags.profile, runId, text, json: flags.json };
  }
  if (command === "journal") {
    const flags = scan(rest, ["--profile", "--json", "--tools"]);
    const [runId, ...extra] = flags.positional;
    if (!runId) throw new Error(`journal needs <run>.\n\n${usage()}`);
    if (extra.length > 0) throw new Error(`journal takes exactly one value, not ${flags.positional.length}.`);
    if (!RUN_ID_PATTERN.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    return { kind: "journal", profile: flags.profile, runId, json: flags.json, tools: flags.tools };
  }
  if (command === "stop") {
    const flags = scan(rest, ["--profile", "--host", "--turn"]);
    if (flags.host) {
      if (flags.turn || flags.positional.length) throw new Error("stop --host takes no run or --turn.");
      return { kind: "stop-host", profile: flags.profile };
    }
    const [runId, ...extra] = flags.positional;
    if (!runId || extra.length) throw new Error(`stop needs one <run>.\n\n${usage()}`);
    if (!RUN_ID_PATTERN.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    return { kind: flags.turn ? "stop-turn" : "stop-run", profile: flags.profile, runId };
  }
  if (command === "script") {
    const flags = scan(rest, ["--profile", "--parameters", "--json"]);
    const [runId, entry, ...extra] = flags.positional;
    if (!runId) throw new Error(`script needs <run>, optionally followed by <entry>.\n\n${usage()}`);
    if (extra.length > 0) throw new Error(`script takes at most two values, not ${flags.positional.length}.`);
    if (!RUN_ID_PATTERN.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    if (flags.parameters !== undefined && entry === undefined) throw new Error("--parameters needs <entry>, the run script it starts.");
    return { kind: "script", profile: flags.profile, runId, entry, parameters: flags.parameters === undefined ? undefined : parsedParameters(flags.parameters), json: flags.json };
  }
  if (command === "share") {
    const flags = scan(rest, ["--profile", "--all", "--none", "--json"]);
    const [runId, ...specs] = flags.positional;
    if (!runId) throw new Error(`share needs <run>, optionally followed by users.\n\n${usage()}`);
    if (!RUN_ID_PATTERN.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    if (flags.none && (specs.length > 0 || flags.all !== undefined)) throw new Error("share --none takes neither users nor --all.");
    const changes = flags.none || specs.length > 0 || flags.all !== undefined;
    return { kind: "share", profile: flags.profile, runId, sharing: changes ? sharingOf(specs, flags.all, "--all") : undefined, json: flags.json };
  }
  throw new Error(command ? `Unknown command: ${command}\n\n${usage()}` : usage());
};

const parsedParameters = (text: string): ScriptParameterValues => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as ScriptParameterValues;
  } catch (error) {
    throw new Error(`--parameters is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  throw new Error("--parameters must be a JSON object of parameters by name.");
};

/** A template first sets up the run and determines its chat partner in doing so; until then the server rejects the message. */
const sendWhenChatReady = async (rpc: RpcClient, runId: string, text: string): Promise<void> => {
  const deadline = Date.now() + CHAT_READY_TIMEOUT_MS;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rpc.call(coreContracts.chat.send, { runId, text });
      return;
    } catch (error) {
      if (!(error instanceof RpcError) || error.domainCode !== "actor-chat-unsupported" || Date.now() >= deadline) throw error;
      if (attempt === 0) note("== The template is setting up the run; the task waits for its chat partner.");
      await delay(POLL_INTERVAL_MS);
    }
  }
};

export type TurnOutcome = "completed" | "interrupted" | "failed";

export const EXIT_CODES: Readonly<Record<TurnOutcome, number>> = { completed: 0, interrupted: 2, failed: 1 };

const shorten = (value: unknown, limit: number): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const collapsed = (text === undefined ? "" : text).replace(/\s+/g, " ").trim();
  return collapsed.length > limit ? `${collapsed.slice(0, limit)}...` : collapsed;
};

const seconds = (from: string | undefined, to: string | undefined): string => {
  const start = from ? Date.parse(from) : Number.NaN;
  const end = to ? Date.parse(to) : Number.NaN;
  return Number.isNaN(start) || Number.isNaN(end) ? "?" : ((end - start) / 1000).toFixed(1);
};

/** A step of the own turn: `line` for stdout (missing on a clean end), `data` for --json. */
export interface ProgressEntry {
  readonly key: string;
  readonly at: string;
  readonly line: string | undefined;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface TurnProgress {
  readonly entries: readonly ProgressEntry[];
  readonly outcome: TurnOutcome | undefined;
  readonly reason: string | undefined;
}

const PENDING: TurnProgress = { entries: [], outcome: undefined, reason: undefined };

const TOOL_ENDS: Readonly<Record<Exclude<TurnToolCall["status"], "running">, string>> = { completed: "ok", failed: "error", interrupted: "cancelled" };

const toolEntries = (call: TurnToolCall): ProgressEntry[] => [
  { key: `tool:${call.id}`, at: call.startedAt, line: `> ${call.name}`, data: { kind: "tool", call } },
  ...call.status === "running" ? [] : [{
    key: `tool-end:${call.id}`,
    at: call.finishedAt ?? call.startedAt,
    line: `< ${call.name} ${seconds(call.startedAt, call.finishedAt ?? undefined)}s ${TOOL_ENDS[call.status]}`,
    data: { kind: "tool-end", call },
  }],
];

/** The questions the turn's actor posed, one line each; a message through send closes them and reaches the actor as its next input. */
const questionEntries = (runId: string, action: Action): ProgressEntry[] => {
  const { questions } = askPayloadOf(action.payload);
  const hint = ` - answer with: ragents send ${runId} "<${questions.length === 1 ? "answer" : "answers"}>"`;
  return [{
    key: `question:${action.id}`,
    at: action.proposedAt,
    line: questions.map((question, index) => `? ${questionLine(question)}${index === questions.length - 1 ? hint : ""}`).join("\n"),
    data: { kind: "question", id: action.id, questions },
  }];
};

const askedIn = (turn: Turn, since: string) => (action: Action): boolean => {
  const at = Date.parse(action.proposedAt);
  return action.owner === ASK_PLUGIN_ID && action.askedBy === turn.actorId && at >= Date.parse(since) && at >= Date.parse(turn.startedAt)
    && (turn.finishedAt === null || at <= Date.parse(turn.finishedAt));
};

const endEntry = (turn: Turn): ProgressEntry => ({
  key: `turn:${turn.id}`,
  at: turn.finishedAt ?? turn.startedAt,
  line: turn.status === "failed" ? `! Turn failed: ${shorten(turn.reason, 300)}`
    : turn.status === "interrupted" ? `! Turn cancelled: ${shorten(turn.reason, 300)}` : undefined,
  data: { kind: "turn", id: turn.id, status: turn.status, reason: turn.reason },
});

/** The owner's new input with this text, the turn that started with it or had it fed in, and its steps from it on. */
export const progressOf = (view: RunView | null, known: ReadonlySet<string>, text: string): TurnProgress => {
  if (!view) return PENDING;
  const input = view.inputs.find((entry) => !known.has(entry.id) && entry.enqueuedBy === view.ownerId && entry.subscriptionId === null
    && entry.content.trim() === text.trim());
  if (!input) return PENDING;
  if (input.lifecycle.kind === "discarded") return { entries: [], outcome: "interrupted", reason: input.lifecycle.reason };
  if (input.lifecycle.kind === "pending") return PENDING;
  const turnId = input.lifecycle.turnId;
  const turn = view.turns.find((entry) => entry.id === turnId);
  if (!turn) return PENDING;
  const entries = [
    ...turn.toolCalls.filter((call) => Date.parse(call.startedAt) >= Date.parse(input.enqueuedAt)).flatMap(toolEntries),
    ...view.actions.filter(askedIn(turn, input.enqueuedAt)).flatMap((action) => questionEntries(view.id, action)),
    ...turn.outputs.filter((output) => output.sequence > input.sequence && output.text.trim()).map((output): ProgressEntry =>
      ({ key: `output:${output.sequence}`, at: output.occurredAt, line: output.text.trim(), data: { kind: "output", output } })),
  ].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  if (turn.status === "running") return { entries, outcome: undefined, reason: undefined };
  return { entries: [...entries, endEntry(turn)], outcome: turn.status, reason: turn.status === "completed" ? undefined : turn.reason ?? "" };
};

interface RunWatch {
  /** Returns as soon as the channel has reported something since the last call; a broken stream is a hard error. */
  readonly changed: () => Promise<void>;
  readonly close: () => void;
}

/** Like web and VS Code: the channel ragents.run first reports ready, then every journal change; ragents.runs.view returns the state. */
const watchRun = (rpc: RpcClient, runId: string): RunWatch => {
  let dirty = false;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;
  const signal = (): void => {
    const waiting = wake;
    wake = undefined;
    waiting?.();
  };
  const fail = (message: string): void => {
    failure ??= new Error(message);
    signal();
  };
  const unsubscribe = rpc.subscribe(coreContracts.channels.run, { runId }, () => {
    dirty = true;
    signal();
  }, (message) => fail(`The run's event stream failed: ${message}`));
  const stopStatus = rpc.onStatus((status) => {
    if (status.kind === "unauthorized") fail(LOGIN_REQUIRED);
  });
  return {
    changed: async () => {
      while (!dirty && !failure) await new Promise<void>((resolve) => { wake = resolve; });
      if (failure) throw failure;
      dirty = false;
    },
    close: () => {
      stopStatus();
      unsubscribe();
    },
  };
};

interface FollowOptions {
  readonly rpc: RpcClient;
  readonly baseUrl: string;
  readonly runId: string;
  readonly text: string;
  readonly json: boolean;
  readonly write: (line: string) => void;
  readonly send: () => Promise<void>;
}

/** Subscribes to the run, remembers the existing inputs, sends the task and follows it through the run view until the turn ends. */
const follow = async (options: FollowOptions): Promise<TurnOutcome> => {
  const { rpc, runId } = options;
  const watch = watchRun(rpc, runId);
  try {
    await watch.changed();
    const before = await rpc.call(runContracts.view, { runId });
    const known = new Set(before?.inputs.map((input) => input.id));
    await options.send();
    return await followSent(options, watch, known);
  } finally {
    watch.close();
  }
};

/** After sending, the turn keeps running on the server whatever fails here; the error says so. */
const followSent = async (options: FollowOptions, watch: RunWatch, known: ReadonlySet<string>): Promise<TurnOutcome> => {
  const { rpc, runId } = options;
  try {
    const written = new Set<string>();
    for (;;) {
      const progress = progressOf(await rpc.call(runContracts.view, { runId }), known, options.text);
      for (const entry of progress.entries.filter((candidate) => !written.has(candidate.key))) {
        written.add(entry.key);
        if (options.json) options.write(JSON.stringify(entry.data));
        else if (entry.line !== undefined) options.write(entry.line);
      }
      if (progress.outcome) {
        if (progress.reason && !options.json) note(`== ${progress.reason}`);
        return progress.outcome;
      }
      await watch.changed();
    }
  } catch (error) {
    if (error instanceof RpcError && error.status === 401) throw error;
    throw new Error(`The turn in ${runId} can no longer be followed through ${options.baseUrl} and may still be running there: `
      + (error instanceof Error ? error.message : String(error)));
  }
};

export type LineWriter = (line: string) => void;

const toStdout: LineWriter = (line) => { process.stdout.write(`${line}\n`); };

/** The registered workstation with this id, as the start option names it; if it is missing, run aborts with the cause. */
const workstationOf = (presentation: unknown, id: string): { client: string; label: string } => {
  const clients = (presentation as WorkspaceBindingPresentation | null)?.clients ?? [];
  const found = clients.find((entry) => entry.id === id);
  if (!found) {
    const registered = clients.map((entry) => `${entry.id} (${entry.label})`).join(", ") || "none";
    throw new Error(`No workstation with the id ${id} is registered with the host; registered: ${registered}. Register with pnpm workspace-client <server-url> <folder> --id ${id}.`);
  }
  return { client: found.id, label: found.label };
};

/** If the template fixes the folder binding itself, any given folder contradicts it; run silently overrules neither side. */
const assertEntryLeavesBinding = async (rpc: RpcClient, entryId: string, folder: string): Promise<void> => {
  const { startEntries } = await withLoginHint(() => rpc.call(coreContracts.plugins.bootstrap, {}));
  const entry = startEntries.find((candidate) => candidate.id === entryId);
  if (!entry) throw new Error(`The template ${entryId} does not exist in this profile, or it is not enabled for your user.`);
  const fixed = entry.fixedStartOptions?.[WORKSPACE_BINDING_OPTION_ID];
  if (fixed !== undefined) {
    throw new Error(`The template ${entryId} fixes the folder binding itself (${JSON.stringify(fixed)}), but the folder ${folder} was given. `
      + "Leave out <folder> or start without this template.");
  }
};

const bindFolder = async (rpc: RpcClient, runId: string, folder: string, command: Extract<AgentCommand, { kind: "run" }>, profile: string, baseUrl: string): Promise<void> => {
  if (command.entry) await assertEntryLeavesBinding(rpc, command.entry, folder);
  const options = await withLoginHint(() => rpc.call(coreContracts.startOptions.list, { runId }));
  const binding = options.find((option) => option.id === WORKSPACE_BINDING_OPTION_ID);
  if (command.workstation) {
    if (!binding) throw new Error(`The profile ${profile} does not know ${WORKSPACE_BINDING_OPTION_ID}; without a folder binding there is no workstation for --workstation.`);
    const machine = workstationOf(binding.presentation, command.workstation);
    await withLoginHint(() => rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_BINDING_OPTION_ID, value: { machine, folder: { path: folder } } }));
    note(`== Run ${runId} on workstation ${machine.label}: ${folder} (${baseUrl})`);
  } else if (binding) {
    await withLoginHint(() => rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_BINDING_OPTION_ID, value: { machine: "server", folder: { path: folder } } }));
    note(`== Run ${runId} on ${folder} (${baseUrl})`);
  } else {
    note(`== Run ${runId} (${baseUrl}); the profile ${profile} does not know ${WORKSPACE_BINDING_OPTION_ID} and creates its workspace itself, ${folder} stays unbound.`);
  }
};

const chooseAccess = async (rpc: RpcClient, runId: string, command: Extract<AgentCommand, { kind: "run" }>): Promise<void> => {
  if (command.access === undefined) return;
  if (command.folder === undefined && command.entry) {
    const { startEntries } = await withLoginHint(() => rpc.call(coreContracts.plugins.bootstrap, {}));
    const entry = startEntries.find((candidate) => candidate.id === command.entry);
    if (!entry) throw new Error(`The template ${command.entry} does not exist in this profile, or it is not enabled for your user.`);
    const binding = entry.fixedStartOptions?.[WORKSPACE_BINDING_OPTION_ID];
    if (binding !== undefined) await withLoginHint(() => rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_BINDING_OPTION_ID, value: binding }));
  }
  await withLoginHint(() => rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_ACCESS_OPTION_ID, value: command.access }));
};

const runCommand = async (command: Extract<AgentCommand, { kind: "run" }>, write: LineWriter): Promise<number> => {
  const folder = command.folder === undefined || (command.workstation && path.win32.isAbsolute(command.folder))
    ? command.folder : path.resolve(callerDirectory(), command.folder);
  if (folder !== undefined && !command.workstation && !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a directory: ${folder}`);
  const settings = command.settings ?? [];
  applySettings(settings);
  const target = await loadProfile(command.profile);
  const baseUrl = await ensureHost(target, settings, command.workstation ? undefined : folder);
  const rpc = client(baseUrl);
  const runId = randomUUID();
  if (folder !== undefined) await bindFolder(rpc, runId, folder, command, target.profile, baseUrl);
  else note(`== Run ${runId} (${baseUrl}) without a folder; the binding comes from ${command.entry ? `the template ${command.entry} or ` : ""}the default of the profile ${target.profile}.`);
  await chooseAccess(rpc, runId, command);
  const sharing = command.sharing;
  if (sharing) {
    const shared = await withLoginHint(() => rpc.call(coreContracts.runs.share, { runId, sharing }));
    note(`== Shared with ${sharingLines(shared.sharing).join(", ")}`);
  }
  const entry = command.entry;
  const agent = command.agent === undefined ? {} : { agent: command.agent };
  if (entry) await withLoginHint(() => rpc.call(coreContracts.chat.start, { runId, entry, ...agent, ...(command.parameters ? { parameters: command.parameters } : {}) }));
  const outcome = await withLoginHint(() => follow({ rpc, baseUrl, runId, text: command.text, json: command.json, write,
    send: () => command.entry
      ? sendWhenChatReady(rpc, runId, command.text)
      : rpc.call(coreContracts.chat.send, { runId, ...agent, text: command.text }).then(() => undefined) }));
  write(`run: ${runId}`);
  return EXIT_CODES[outcome];
};

const sendCommand = async (command: Extract<AgentCommand, { kind: "send" }>, write: LineWriter): Promise<number> => {
  const target = await loadProfile(command.profile);
  const baseUrl = await addressOf(target);
  if (!await healthy(baseUrl)) throw new Error(`No RAgents server responds at ${baseUrl}; start it with ragents run.`);
  const rpc = client(baseUrl);
  const outcome = await withLoginHint(() => follow({ rpc, baseUrl, runId: command.runId, text: command.text, json: command.json, write,
    send: () => rpc.call(coreContracts.chat.send, { runId: command.runId, text: command.text }).then(() => undefined) }));
  write(`run: ${command.runId}`);
  return EXIT_CODES[outcome];
};

/** With RAGENTS_URL the journal is on the server, not in the data folder of the local profile; ragents.runs.events needs runs.inspect. */
const serverJournal = async (target: ProfileTarget, runId: string): Promise<readonly JournalEvent[]> => {
  const baseUrl = await addressOf(target);
  try {
    const events = await withLoginHint(() => client(baseUrl).call(runContracts.events, { runId }));
    return events.map((event) => ({ sequence: event.sequence, type: event.type, actorId: event.actorId, occurredAt: event.occurredAt,
      payload: event.payload as Record<string, unknown> }));
  } catch (error) {
    if (error instanceof RpcError && error.status === 403) throw new Error(`The journal through ${baseUrl} needs the permission runs.inspect: ${error.message}`);
    throw error;
  }
};

const journalCommand = async (command: Extract<AgentCommand, { kind: "journal" }>, write: LineWriter): Promise<number> => {
  const target = await loadProfile(command.profile);
  const events = process.env.RAGENTS_URL ? await serverJournal(target, command.runId) : readJournal(target.dataDirectory, command.runId);
  if (command.json) for (const event of events) write(JSON.stringify(event));
  else for (const line of journalLines(events, command.tools ? "tools" : "chat", 0)) write(line);
  return 0;
};

const stopCommand = async (command: Extract<AgentCommand, { kind: "stop-turn" | "stop-run" }>): Promise<number> => {
  const target = await loadProfile(command.profile);
  const rpc = client(await addressOf(target));
  if (command.kind === "stop-run") {
    await withLoginHint(() => stopWholeRun(rpc, command.runId));
    note(`== Run ${command.runId} stopped; ragents send continues with the waiting inputs`);
    return 0;
  }
  const actorId = await withLoginHint(() => interruptPrimaryTurn(rpc, command.runId));
  note(`== Running turn of ${actorId} in ${command.runId} interrupted; the run stays active`);
  return 0;
};

const scriptCommand = async (command: Extract<AgentCommand, { kind: "script" }>, write: LineWriter): Promise<number> => {
  const target = await loadProfile(command.profile);
  const baseUrl = await addressOf(target);
  if (!await healthy(baseUrl)) throw new Error(`No RAgents server responds at ${baseUrl}; start it with ragents run.`);
  const rpc = client(baseUrl);
  if (command.entry === undefined) {
    const scripts = await withLoginHint(() => rpc.call(coreContracts.runs.scripts, { runId: command.runId }));
    for (const script of scripts) {
      write(command.json ? JSON.stringify(script) : `${script.id}  ${script.title}${script.available ? "" : ` (not available: ${script.reason ?? "no reason given"})`}`);
    }
    return 0;
  }
  const started = await withLoginHint(() => rpc.call(coreContracts.runs.startScript, { runId: command.runId, entry: command.entry!, ...(command.parameters ? { parameters: command.parameters } : {}) }));
  write(command.json ? JSON.stringify(started) : `script: @${started.handle}, start ${started.count}`);
  write(`run: ${command.runId}`);
  return 0;
};

/** One line per target of the sharing; nobody if the run is shared with no one. */
export const sharingLines = (sharing: { everyone: RunShareAccess | null; users: readonly { userId: string; label: string; access: RunShareAccess }[] }): string[] => {
  const lines = [
    ...sharing.everyone ? [`everyone: ${sharing.everyone}`] : [],
    ...sharing.users.map((user) => `${user.userId} (${user.label}): ${user.access}`),
  ];
  return lines.length > 0 ? lines : ["nobody"];
};

const shareCommand = async (command: Extract<AgentCommand, { kind: "share" }>, write: LineWriter): Promise<number> => {
  const target = await loadProfile(command.profile);
  const baseUrl = await addressOf(target);
  if (!await healthy(baseUrl)) throw new Error(`No RAgents server responds at ${baseUrl}; start it with ragents run.`);
  const rpc = client(baseUrl);
  const result = await withLoginHint(() => command.sharing
    ? rpc.call(coreContracts.runs.share, { runId: command.runId, sharing: command.sharing })
    : rpc.call(coreContracts.runs.sharing, { runId: command.runId }));
  if (command.json) write(JSON.stringify(result));
  else for (const line of sharingLines(result.sharing)) write(line);
  return 0;
};

const stopHostCommand = async (command: Extract<AgentCommand, { kind: "stop-host" }>): Promise<number> => {
  const target = await loadProfile(command.profile);
  const noted = readHostRecord(target.dataDirectory);
  if (!noted) throw new Error(`No host is remembered for the profile ${command.profile} (${hostRecordFile(target.dataDirectory)} is missing).`);
  if (!alive(noted.pid)) {
    removeHostRecord(target.dataDirectory, noted.pid);
    note(`== The remembered host (PID ${noted.pid}) is no longer running; the record is removed.`);
    return 0;
  }
  const answering = await hostPidAt(noted.url);
  if (answering !== noted.pid) {
    removeHostRecord(target.dataDirectory, noted.pid);
    const found = answering === undefined ? "no host that reports its PID" : `another host (PID ${answering})`;
    throw new Error(`Found at ${noted.url}: ${found}; the remembered PID ${noted.pid} does not provably belong to the host and is not stopped. The record is removed.`);
  }
  process.kill(noted.pid, "SIGTERM");
  const deadline = Date.now() + HOST_STOP_TIMEOUT_MS;
  while (Date.now() < deadline && alive(noted.pid)) await delay(250);
  if (alive(noted.pid)) {
    process.kill(noted.pid, "SIGKILL");
    await delay(500);
  }
  removeHostRecord(target.dataDirectory, noted.pid);
  note(`== Host ${noted.url} (PID ${noted.pid}) stopped`);
  return 0;
};

export const execute = async (command: AgentCommand, write: LineWriter = toStdout): Promise<number> => {
  if (command.kind === "call" || command.kind === "call-list") return callCommand(command, write);
  if (command.kind === "run") return runCommand(command, write);
  if (command.kind === "send") return sendCommand(command, write);
  if (command.kind === "journal") return journalCommand(command, write);
  if (command.kind === "stop-turn" || command.kind === "stop-run") return stopCommand(command);
  if (command.kind === "script") return scriptCommand(command, write);
  if (command.kind === "share") return shareCommand(command, write);
  return stopHostCommand(command);
};

const main = async (): Promise<number> => {
  const argv = process.argv.slice(2);
  if (argv[0] === "--help" || argv[0] === "help") {
    console.log(usage());
    return 0;
  }
  if (argv.length === 0) {
    console.error(usage());
    return 1;
  }
  if (argv[0] === "hosts") {
    if (argv.length > 2 || argv[1] !== undefined && argv[1] !== "--json") throw new Error("Usage: ragents hosts [--json]");
    const hosts = (await discoverHosts()).map(({ pid, kind, profile, folders, url, version, runningTurns, startedAt, dataDirectory }) =>
      ({ pid, kind, profile, folders, url, version, runningTurns, startedAt, dataDirectory }));
    if (argv[1]) console.log(JSON.stringify(hosts));
    else {
      console.log("PID\tKIND\tPROFILE\tWORKSPACE\tURL\tVERSION\tTURNS");
      for (const host of hosts) console.log([host.pid, host.kind, host.profile, host.folders.join(", ") || "-", host.url, host.version, host.runningTurns ?? "-"].join("\t"));
    }
    return 0;
  }
  if (argv[0] === "acp") { await (await import("../acp/acp-cli.ts")).main(argv.slice(1)); return 0; }
  if (argv[0] === "ahp") { await (await import("../ahp/ahp-cli.ts")).main(argv.slice(1)); return 0; }
  if (argv[0] === "plugin") return (await import("../plugin/plugin-cli.ts")).main(argv.slice(1));
  return execute(parseArguments(argv));
};

const moduleUrl: string | undefined = import.meta.url;
if (moduleUrl && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(moduleUrl)) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
