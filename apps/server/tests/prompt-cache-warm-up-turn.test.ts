import assert from "node:assert/strict";
import test from "node:test";
import { startProductProfile } from "./fixtures/profile-agent-context.ts";

type Completion = { model: string; max_tokens: number; tools?: unknown[] };

const reply = (call: Completion) => {
  const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model: call.model,
    choices: [{ index: 0, delta: { content: call.tools ? "Hi" : "ABSTAIN" }, finish_reason: "stop" }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
};

test("a turn that starts stops the prompt cache warm-up and skips the remaining agents", async (t) => {
  const warmUps: { call: Completion; signal: AbortSignal | undefined }[] = [];
  let warming!: () => void;
  const warmingStarted = new Promise<void>((resolve) => { warming = resolve; });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = JSON.parse(await new Request(input, init).text()) as Completion;
    if (call.max_tokens !== 1) return reply(call);
    const signal = init?.signal ?? undefined;
    warmUps.push({ call, signal });
    warming();
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const lines: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => { lines.push(args.join(" ")); });
  const fixture = await startProductProfile(t, ["model_list"], { warmPromptCache: true });
  await warmingStarted;

  await (await fixture.provider.get("first-chat")).send("Hello.");
  await fixture.engine.scheduler.waitForIdle();
  while (!lines.some((line) => line.startsWith("Prompt cache warm-up"))) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(lines.filter((line) => line.startsWith("Prompt cache warm-up")), ["Prompt cache warm-up stopped; skipped: assistant, reader"]);
  assert.deepEqual(warmUps.map(({ call, signal }) => [call.model, signal?.aborted]), [["assistant", true]]);
  assert.deepEqual(fixture.engine.runtime.view("first-chat").turns.map((turn) => turn.status), ["completed"]);
});
