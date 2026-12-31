import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { ClaudeSession, type ClaudeEvent, type SessionOptions } from "../src/index.ts";

type Json = Record<string, unknown>;

export interface Scenario {
  /** One list of messages and steps per prompt; see fake-claude.mjs. */
  readonly turns?: readonly (readonly Json[])[];
  readonly start?: { readonly result?: Json; readonly stderr?: string };
  readonly refuse?: Readonly<Record<string, string>>;
  readonly stubborn?: boolean;
}

export const setup = (context: TestContext, scenario: Scenario = {}) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "ragents-claude-")));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const [bin, folder, config] = ["bin", "project", "config"].map((name) => path.join(root, name)) as [string, string, string];
  for (const name of [bin, folder, config]) mkdirSync(name);
  const program = path.join(bin, "claude");
  writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL("fake-claude.mjs", import.meta.url))}" "$@"\n`);
  chmodSync(program, 0o755);
  const scenarioFile = path.join(root, "scenario.json");
  writeFileSync(scenarioFile, JSON.stringify({ turns: [], ...scenario }));
  const record = path.join(root, "record.jsonl");
  const environment = { PATH: bin, CLAUDE_CONFIG_DIR: config, FAKE_CLAUDE_SCENARIO: scenarioFile, FAKE_CLAUDE_RECORD: record };
  const received = (): readonly Json[] =>
    existsSync(record) ? readFileSync(record, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Json) : [];
  return {
    folder,
    environment,
    program,
    received,
    /** The arguments of every start so far. */
    starts: () => received().flatMap((entry) => Array.isArray(entry.args) ? [entry.args as readonly string[]] : []),
    started: () => received()[0] as { readonly pid: number; readonly args: readonly string[]; readonly folder: string; readonly todoTools: string },
    /** What the client answered to a request of Claude Code. */
    answerTo: (requestId: string) => received()
      .filter((message) => message.type === "control_response")
      .map((message) => message.response as Json)
      .find((response) => response.request_id === requestId),
    store: (id: string, records: readonly Json[], project = folder) => {
      const target = path.join(config, "projects", project.replace(/[^a-zA-Z0-9]/g, "-"));
      mkdirSync(target, { recursive: true });
      writeFileSync(path.join(target, `${id}.jsonl`), `${records.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
    },
  };
};

export type Fake = ReturnType<typeof setup>;

export const openSession = async (context: TestContext, fake: Fake, options: Partial<SessionOptions> = {}) => {
  const events: ClaudeEvent[] = [];
  const watchers = new Set<() => void>();
  const session = await ClaudeSession.open({
    folder: fake.folder,
    environment: fake.environment,
    ...options,
    onEvent: (event) => {
      events.push(event);
      watchers.forEach((watcher) => watcher());
    },
  });
  context.after(() => session.close());
  /** Resolves with the nth event of a type, also when it has already arrived. */
  const next = <Type extends ClaudeEvent["type"]>(type: Type, count = 1) => new Promise<Extract<ClaudeEvent, { type: Type }>>((resolve) => {
    const check = () => {
      const found = events.filter((event): event is Extract<ClaudeEvent, { type: Type }> => event.type === type)[count - 1];
      if (!found) return;
      watchers.delete(check);
      resolve(found);
    };
    watchers.add(check);
    check();
  });
  return { session, events, next };
};

export const runs = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const assistant = (content: readonly Json[], more: Json = {}): Json =>
  ({ type: "assistant", uuid: "answer-1", message: { id: "message-1", role: "assistant", content }, parent_tool_use_id: null, ...more });

export const toolUse = (id: string, name: string, input: Json, more: Json = {}): Json => assistant([{ type: "tool_use", id, name, input }], more);

export const toolResult = (id: string, content: string, more: Json = {}): Json =>
  ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] }, parent_tool_use_id: null, ...more });

export const permissionRequest = (requestId: string, toolCallId: string, toolName: string, input: Json, more: Json = {}): Json =>
  ({ type: "control_request", request_id: requestId, request: { subtype: "can_use_tool", tool_name: toolName, tool_use_id: toolCallId, input, ...more } });

export const done: Json = { type: "result", subtype: "success", is_error: false, result: "Done", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 } };

export const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 };
