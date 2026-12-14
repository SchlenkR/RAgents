import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { startProductProfile } from "./fixtures/profile-agent-context.ts";

type Completion = Record<string, unknown> & {
  model: string;
  max_tokens: number;
  messages: { role: string; content: unknown }[];
  tools?: unknown[];
};

const reply = (call: Completion) => {
  const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model: call.model,
    choices: [{ index: 0, delta: { content: call.tools ? "Hi" : "ABSTAIN" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 40, completion_tokens: 1, total_tokens: 41 } };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
};

const recordLog = (t: TestContext) => {
  const lines: string[] = [];
  const log = console.log;
  t.mock.method(console, "log", (...args: unknown[]) => {
    lines.push(args.join(" "));
    log(...args);
  });
  const waitFor = async (count: number) => {
    while (lines.filter((line) => line.startsWith("Prompt cache warm-up")).length < count) await new Promise((resolve) => setTimeout(resolve, 10));
    return lines.filter((line) => line.startsWith("Prompt cache warm-up"));
  };
  return waitFor;
};

const systemTextOf = (call: Completion) => (call.messages[0]!.content as { text: string }[])[0]!.text;

const withSystemText = (call: Completion, text: string): Completion =>
  ({ ...call, messages: [{ role: "system", content: [{ type: "text", text }] }, ...call.messages.slice(1)] });

test("the prompt cache warm-up sends each opted-in agent's first chat request with one output token and no run", async (t) => {
  const requests: Completion[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = JSON.parse(await new Request(input, init).text()) as Completion;
    requests.push(call);
    return reply(call);
  });
  const warmUpLog = recordLog(t);
  const fixture = await startProductProfile(t, ["model_list"], { warmPromptCache: true });
  const lines = await warmUpLog(2);
  assert.match(lines[0]!, /^Prompt cache warm-up of assistant on example\/assistant: \d+ ms, 40 prompt tokens$/);
  assert.match(lines[1]!, /^Prompt cache warm-up of reader on example\/reasoner: \d+ ms, 40 prompt tokens$/);
  const [assistantWarm, readerWarm] = requests.splice(0);
  assert.deepEqual([assistantWarm?.model, assistantWarm?.max_tokens, readerWarm?.model, readerWarm?.max_tokens], ["assistant", 1, "reasoner", 1]);
  assert.deepEqual(fixture.engine.journal.runIds(), []);

  await (await fixture.provider.get("assistant-chat")).send("Hello.");
  await fixture.engine.scheduler.waitForIdle();
  await (await fixture.provider.get("reader-chat")).send("Hello.", undefined, undefined, undefined, undefined, undefined, "reader");
  await fixture.engine.scheduler.waitForIdle();
  const [assistantReal, readerReal] = requests.filter((call) => call.tools);
  assert.deepEqual({ ...assistantReal!, max_tokens: 1 }, assistantWarm);
  assert.ok(systemTextOf(readerReal!).startsWith(`${systemTextOf(readerWarm!)}\n\n# Working directory\n\nYour working directory is `));
  assert.deepEqual(withSystemText({ ...readerReal!, max_tokens: 1 }, systemTextOf(readerWarm!)), readerWarm);
  assert.deepEqual(readerWarm!.reasoning, { effort: "low" });
  assert.deepEqual(fixture.engine.journal.runIds(), ["assistant-chat", "reader-chat"]);
});
