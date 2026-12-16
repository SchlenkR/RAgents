import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessages, type Message } from "@schlenkr/quassel";
import { chatTimestampOptions } from "../src/chat/QuasselHost";

const render = (messages: Message[], running = false) => renderToStaticMarkup(createElement(ChatMessages, { messages, running, detailMode: "grouped" }));

const steps: Message[] = [
  { key: "thinking", role: "thinking", text: "Internal thinking text", closed: true },
  { key: "read", role: "tool", text: "read", tool: { id: "read", name: "read", arguments: "{}", result: "File content" } },
  { key: "bash", role: "tool", text: "bash", tool: { id: "bash", name: "bash", arguments: "{}", result: "Output" } },
];

test("grouped mode merges consecutive steps between answers into one collapsed line", () => {
  const html = render([
    { key: "question", role: "user", text: "My question" },
    ...steps,
    { key: "answer", role: "assistant", text: "First answer", closed: true },
    { key: "solo", role: "tool", text: "grep", tool: { id: "grep", name: "grep", arguments: "{}", result: "Match" } },
    { key: "answer2", role: "assistant", text: "Second answer", closed: true },
  ]);
  assert.deepEqual([...html.matchAll(/<button aria-expanded="false"[^>]*>.*?>([0-9]+ steps?)</g)].map((match) => match[1]), ["3 steps", "1 step"]);
  assert.doesNotMatch(html, /data-step="line"|Internal thinking text|File content|>read<|>bash<|>grep</);
  assert.doesNotMatch(html, /qsl:text-wave/);
  assert.ok(html.includes("First answer") && html.includes("Second answer"));
});

test("timestamps above a group leave the steps visible and expandable", () => {
  const messages = steps.map((step) => ({ ...step, at: "2026-09-22T14:05:00Z" }));
  for (const layout of ["regular", "compact"] as const) {
    const timestampOptions = chatTimestampOptions(layout);
    assert.equal(timestampOptions.locale, navigator.language);
    const html = renderToStaticMarkup(createElement(ChatMessages, {
      messages, detailMode: "grouped", stepsExpandable: true, showTimestamps: true, timestampOptions,
    }));
    assert.equal((html.match(/data-timestamp-position="above"/g) ?? []).length, 1);
    assert.equal(html.includes('data-chat="day-separator"'), true);
    assert.match(html, /<button aria-expanded="false"[^>]*>.*?3 steps/);
  }
});

test("the running group names the current step with a single wave", () => {
  const running = render([...steps, { key: "open", role: "tool", text: "write", tool: { id: "write", name: "write", arguments: "{}" } }], true);
  assert.match(running.replace(/<[^>]+>/g, ""), /4 steps, write \.\.\./);
  assert.equal(running.match(/qsl:text-wave/g)?.length, 1);
  assert.doesNotMatch(running, /data-chat="working"/);
  const thinking = render([...steps, { key: "thought", role: "thinking", text: "New thought", closed: false }], true);
  assert.match(thinking.replace(/<[^>]+>/g, ""), /4 steps, Thinking \.\.\./);
  assert.match(render(steps, true), /data-chat="working" role="status"/);
});
