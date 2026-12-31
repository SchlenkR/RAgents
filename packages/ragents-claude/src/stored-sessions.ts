import { createReadStream } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { configFolder } from "./config-folder.ts";
import { ClaudeError } from "./errors.ts";
import { EventReader } from "./event-reader.ts";
import type { ClaudeEvent } from "./events.ts";
import { objectFrom, objectsFrom, parseObject, textFrom, type JsonObject } from "./json.ts";
import { promptText, tagText, titleFrom } from "./prompt-text.ts";
import { answersFrom, QUESTION_TOOL, questionsFrom } from "./questions.ts";

const HEAD_RECORDS = 200;
const TAIL_BYTES = 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
/** Image data, which makes files too large for the memory and is not shown. */
const IMAGE_DATA = /("type":"base64","media_type":"[^"]*","data":|"base64":)"[^"]*"/g;
const FOLDER_NAME_LENGTH = 200;
/** How Claude Code marks sessions that a program drives: sdk-cli, sdk-ts, sdk-py. */
const SCRIPT_ENTRY = "sdk-";

export interface StoredSession {
  readonly id: string;
  readonly title: string;
  readonly folder: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Only ever driven by a program such as `claude -p`, never in the terminal or an editor. */
  readonly isScripted: boolean;
}

/** A prompt or a background event and everything that followed until the next one; previous leads back through the conversation. */
interface StoredTurn {
  readonly previous: StoredTurn | undefined;
  readonly records: JsonObject[];
}

/** What a running Claude Code reports itself, so that it is not read from the file as well. */
export interface LiveTurn {
  readonly messageIds: ReadonlySet<string>;
  /** The end of the turn before, as an ISO timestamp. */
  readonly after: string;
}

type RecordKind = "prompt" | "background" | "interrupt" | "queued" | "output" | "other";

const projectsFolder = (environment: NodeJS.ProcessEnv): string =>
  path.join(configFolder(environment), "projects");

const namesIn = async (folder: string): Promise<readonly string[]> => {
  try {
    return await readdir(folder);
  } catch {
    return [];
  }
};

const commandOutput = (text: string): string | undefined =>
  text.startsWith("<local-command-stdout>") ? tagText(text, "local-command-stdout")
    : text.startsWith("<bash-stdout>") ? tagText(text, "bash-stdout")
      : undefined;

const rawText = (record: JsonObject): string =>
  record.type === "system" ? textFrom(record.content) ?? "" : promptText(objectFrom(record.message).content) ?? "";

const kindOf = (record: JsonObject): RecordKind => {
  const attachment = objectFrom(record.attachment);
  const origin = textFrom(objectFrom(attachment.origin ?? record.origin).kind) ?? "human";
  if (record.type === "attachment") {
    return attachment.type === "queued_command" && attachment.commandMode === "prompt" && attachment.isMeta !== true && origin === "human" ? "queued" : "other";
  }
  if (record.type === "system") return record.subtype === "local_command" && commandOutput(rawText(record)) !== undefined ? "output" : "other";
  if (record.type !== "user" || record.isCompactSummary === true || promptText(objectFrom(record.message).content) === undefined) return "other";
  if (origin !== "human") return "background";
  if (record.isMeta === true) return "other";
  const text = rawText(record);
  if (text.startsWith("[Request interrupted by user")) return "interrupt";
  return commandOutput(text) === undefined ? "prompt" : "output";
};

/** The messages and titles of a file from a position on, one at a time. */
async function* recordsOf(file: string, start = 0): AsyncGenerator<JsonObject> {
  let rest = "";
  for await (const chunk of createReadStream(file, { encoding: "utf8", start, highWaterMark: CHUNK_BYTES })) {
    const lines = `${rest}${chunk}`.split("\n");
    rest = lines.pop() ?? "";
    yield* lines.flatMap(recordFrom);
  }
  yield* recordFrom(rest);
}

const recordFrom = (line: string): readonly JsonObject[] => {
  if (!line.includes('"uuid":"') && !line.includes('-title"')) return [];
  const record = parseObject(line.replace(IMAGE_DATA, '$1""'));
  return record.isSidechain === true ? [] : [record];
};

/** The turns that lead to the newest record; what the user rewound stays out. */
const turnsFrom = (records: readonly JsonObject[]): readonly StoredTurn[] => {
  const turnOf = new Map<string, StoredTurn | undefined>();
  let last: StoredTurn | undefined;
  for (const record of records) {
    const parent = textFrom(record.parentUuid) ?? textFrom(record.logicalParentUuid);
    const owner = parent === undefined ? undefined : turnOf.has(parent) ? turnOf.get(parent) : last;
    const kind = kindOf(record);
    const turn = kind === "prompt" || kind === "background" ? { previous: owner, records: [] } : owner;
    turn?.records.push(record);
    turnOf.set(textFrom(record.uuid) ?? "", turn);
    last = turn ?? last;
  }
  const turns: StoredTurn[] = [];
  for (let turn = last; turn; turn = turn.previous) turns.unshift(turn);
  return turns;
};

const isLive = ({ records: [first] }: StoredTurn, { messageIds, after }: LiveTurn): boolean =>
  messageIds.has(textFrom(first?.uuid) ?? "") || (textFrom(first?.timestamp) ?? "") > after;

const turnsBefore = (turns: readonly StoredTurn[], live: LiveTurn | undefined): readonly StoredTurn[] => {
  const start = live ? turns.findIndex((turn) => isLive(turn, live)) : -1;
  return start < 0 ? turns : turns.slice(0, start);
};

const taken = (id: unknown, content: unknown, timestamp: unknown): JsonObject => ({ type: "user", isReplay: true, uuid: id, timestamp, message: { content } });

/** The stored record in the shape in which Claude Code reports it live. */
const messageFrom = (record: JsonObject): JsonObject | undefined => {
  const attachment = objectFrom(record.attachment);
  switch (kindOf(record)) {
    case "prompt": return taken(record.uuid, objectFrom(record.message).content, record.timestamp);
    case "queued": return taken(attachment.source_uuid, attachment.prompt, record.timestamp);
    case "output": return { type: "assistant", uuid: record.uuid, message: { content: [{ type: "text", text: commandOutput(rawText(record)) }] } };
    case "other":
      if (record.type === "assistant") return record;
      return record.type === "user"
        ? { type: "user", message: record.message, tool_use_result: record.toolUseResult, tool_result_meta: [{ write_kind: record.toolResultWriteKind }] }
        : undefined;
    default: return undefined;
  }
};

const turnEnd = (turn: StoredTurn): JsonObject => {
  const answer = turn.records.findLast((record) => record.type === "assistant") ?? {};
  const message = objectFrom(answer.message);
  if (turn.records.some((record) => kindOf(record) === "interrupt") || message.stop_reason === "tool_use") return { type: "result", terminal_reason: "aborted" };
  return { type: "result", is_error: answer.error !== undefined, result: objectsFrom(message.content).map((block) => textFrom(block.text) ?? "").join("\n") };
};

const messagesFrom = (turn: StoredTurn): readonly JsonObject[] => [
  { type: "system", subtype: "init", timestamp: turn.records[0]?.timestamp },
  ...turn.records.map(messageFrom).filter((message) => message !== undefined),
  turnEnd(turn),
];

/** Live, a question arrives as a request; stored, only its tool call and result remain. */
const questionEvents = (message: JsonObject, inputs: ReadonlyMap<string, JsonObject>): readonly ClaudeEvent[] =>
  objectsFrom(objectFrom(message.message).content).flatMap((block) => {
    const toolCallId = textFrom(block.tool_use_id) ?? "";
    const input = block.type === "tool_result" ? inputs.get(toolCallId) : undefined;
    if (!input) return [];
    const answers = answersFrom(objectFrom(message.tool_use_result).answers);
    return [
      { type: "questionAsked", requestId: toolCallId, toolCallId, questions: questionsFrom(input) },
      { type: "questionClosed", requestId: toolCallId, ...answers ? { answers } : {} },
    ];
  });

const questionInputs = (messages: readonly JsonObject[]): ReadonlyMap<string, JsonObject> =>
  new Map(messages.filter((message) => message.type === "assistant").flatMap((message) =>
    objectsFrom(objectFrom(message.message).content).flatMap((block) =>
      block.type === "tool_use" && block.name === QUESTION_TOOL ? [[textFrom(block.id) ?? "", objectFrom(block.input)] as const] : [])));

const conversationFile = async (id: string, environment: NodeJS.ProcessEnv): Promise<string> => {
  const projects = projectsFolder(environment);
  for (const project of /^[\w-]+$/.test(id) ? await namesIn(projects) : []) {
    const file = path.join(projects, project, `${id}.jsonl`);
    if (await stat(file).then((entry) => entry.isFile(), () => false)) return file;
  }
  throw new ClaudeError("session-not-found", `Claude Code has no saved session ${id} on this computer.`);
};

const givenTitle = (records: readonly JsonObject[]): string | undefined =>
  textFrom(records.findLast((record) => record.type === "custom-title")?.customTitle)
    ?? textFrom(records.findLast((record) => record.type === "ai-title")?.aiTitle);

const firstPrompt = (records: readonly JsonObject[]): string | undefined => {
  const prompt = records.find((record) => kindOf(record) === "prompt");
  return prompt && titleFrom(rawText(prompt));
};

/** Changes whenever something was added to the conversation; undefined as long as nothing is saved. */
export const conversationVersion = async (id: string, environment: NodeJS.ProcessEnv = process.env): Promise<number | undefined> => {
  try {
    return (await stat(await conversationFile(id, environment))).size;
  } catch {
    return undefined;
  }
};

/** The conversation so far, as the events that a live session reports; read from the files of Claude Code. */
export const readConversation = async (id: string, environment: NodeJS.ProcessEnv = process.env, live?: LiveTurn): Promise<readonly ClaudeEvent[]> => {
  const records = await Array.fromAsync(recordsOf(await conversationFile(id, environment)));
  const messages = turnsBefore(turnsFrom(records), live).flatMap(messagesFrom);
  const inputs = questionInputs(messages);
  const reader = new EventReader(id, undefined);
  const title = givenTitle(records) ?? firstPrompt(records);
  return [
    ...title === undefined ? [] : [{ type: "title", title } as const],
    ...messages.flatMap((message) => [...questionEvents(message, inputs), ...reader.read(message)]),
  ];
};

const tailOf = async (file: string): Promise<readonly JsonObject[]> =>
  Array.fromAsync(recordsOf(file, Math.max(0, (await stat(file)).size - TAIL_BYTES)));

/** The title that Claude Code or the user gave; it is saved but not reported to a running session. */
export const readTitle = async (id: string, environment: NodeJS.ProcessEnv): Promise<string | undefined> => {
  try {
    return givenTitle(await tailOf(await conversationFile(id, environment)));
  } catch {
    return undefined;
  }
};

/** The beginning of a file, at least up to the first prompt. */
const headOf = async (file: string): Promise<readonly JsonObject[]> => {
  const records: JsonObject[] = [];
  let prompted = false;
  for await (const record of recordsOf(file)) {
    records.push(record);
    prompted ||= kindOf(record) === "prompt";
    if (prompted && records.length >= HEAD_RECORDS) break;
  }
  return records;
};

/** Without a folder, the one in which the session started. */
const storedSession = async (file: string, wanted?: string): Promise<StoredSession | undefined> => {
  const entry = await stat(file);
  const head = await headOf(file);
  const tail = await tailOf(file);
  const title = givenTitle(tail) ?? givenTitle(head) ?? firstPrompt(head);
  const folders = [...head, ...tail].flatMap((record) => textFrom(record.cwd) ?? []);
  const folder = wanted ?? folders[0];
  if (title === undefined || folder === undefined || !folders.includes(folder)) return undefined;
  const entries = [...head, ...tail].flatMap((record) => textFrom(record.entrypoint) ?? []);
  const newest = tail.findLast((record) => record.type === "user" || record.type === "assistant");
  return {
    id: path.basename(file, ".jsonl"),
    title,
    folder,
    createdAt: textFrom(head.find((record) => record.timestamp !== undefined)?.timestamp) ?? entry.birthtime.toISOString(),
    updatedAt: textFrom(newest?.timestamp) ?? entry.mtime.toISOString(),
    isScripted: entries.length > 0 && entries.every((name) => name.startsWith(SCRIPT_ENTRY)),
  };
};

/** The saved sessions of a folder, newest first; Claude Code has no command for this, so its files are read. */
export const listSessions = async (folder: string, environment: NodeJS.ProcessEnv = process.env): Promise<readonly StoredSession[]> => {
  const projects = projectsFolder(environment);
  const started = await realpath(folder);
  const name = started.replace(/[^a-zA-Z0-9]/g, "-");
  const matches = (project: string) => name.length > FOLDER_NAME_LENGTH ? project.startsWith(`${name.slice(0, FOLDER_NAME_LENGTH)}-`) : project === name;
  const files = (await Promise.all((await namesIn(projects)).filter(matches).map(async (project) =>
    (await namesIn(path.join(projects, project))).filter((file) => file.endsWith(".jsonl")).map((file) => path.join(projects, project, file))))).flat();
  const sessions = await Promise.all(files.map((file) => storedSession(file, started)));
  return sessions.filter((session) => session !== undefined).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
};

interface KnownFile {
  readonly changed: number;
  readonly session: Promise<StoredSession | undefined>;
}

/** The newest wanted sessions of all folders; reads a file again only after it changed. */
export class SessionCatalog {
  readonly #known = new Map<string, KnownFile>();

  constructor(private readonly environment: NodeJS.ProcessEnv, private readonly limit: number, private readonly isWanted: (session: StoredSession) => boolean) {}

  async list(): Promise<readonly StoredSession[]> {
    const projects = projectsFolder(this.environment);
    const files = (await Promise.all((await namesIn(projects)).map(async (project) =>
      (await namesIn(path.join(projects, project))).filter((file) => file.endsWith(".jsonl")).map((file) => path.join(projects, project, file))))).flat();
    const dated = await Promise.all(files.map((file) => stat(file).then(({ mtimeMs }) => [{ file, changed: mtimeMs }], () => [])));
    const newest = dated.flat().sort((left, right) => right.changed - left.changed);
    const present = new Set(newest.map(({ file }) => file));
    for (const file of this.#known.keys()) if (!present.has(file)) this.#known.delete(file);
    const wanted: StoredSession[] = [];
    for (let start = 0; start < newest.length && wanted.length < this.limit; start += this.limit) {
      const sessions = await Promise.all(newest.slice(start, start + this.limit).map((entry) => this.#read(entry)));
      wanted.push(...sessions.filter((session) => session !== undefined).filter(this.isWanted));
    }
    return wanted.slice(0, this.limit);
  }

  #read({ file, changed }: { readonly file: string; readonly changed: number }): Promise<StoredSession | undefined> {
    const known = this.#known.get(file);
    if (known?.changed === changed) return known.session;
    const session = storedSession(file).catch(() => undefined);
    this.#known.set(file, { changed, session });
    return session;
  }
}
