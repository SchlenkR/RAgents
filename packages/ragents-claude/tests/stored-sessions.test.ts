import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { listSessions, readConversation } from "../src/index.ts";
import { done, openSession, setup, toolResult, toolUse } from "./setup.ts";

type Json = Record<string, unknown>;

const ID = "44444444-0000-4000-8000-000000000004";
const at = (minute: number) => `2030-01-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** Links records in order; an explicit parentUuid branches off. */
const chain = (cwd: string, records: readonly Json[]): readonly Json[] => records.map((record, index) =>
  ({ uuid: `record-${index}`, parentUuid: index ? `record-${index - 1}` : null, cwd, timestamp: at(index), ...record }));

const prompt = (content: unknown, more: Json = {}): Json => ({ type: "user", message: { role: "user", content }, ...more });
const answer = (text: string, more: Json = {}): Json => ({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text }] }, ...more });
const stored = ({ uuid: _uuid, tool_use_result: toolUseResult, ...message }: Json): Json => ({ ...message, toolUseResult });

test("a past conversation returns as the events of a live session", async (context) => {
  const fake = setup(context);
  const question = { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [] }] };
  fake.store(ID, [
    { type: "session-owner", accountId: "private-account" },
    ...chain(fake.folder, [
      prompt([{ type: "text", text: "<ide_opened_file>notes.txt</ide_opened_file>" }, { type: "text", text: "Paint the door" }]),
      { type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "The color is open." }] } },
      stored(toolUse("tool-1", "AskUserQuestion", question)),
      stored(toolResult("tool-1", "Blue", { tool_use_result: { answers: { "Which color?": "Blue" } } })),
      { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "Use two coats", source_uuid: "queued-1" } },
      stored(toolUse("tool-2", "TodoWrite", { todos: [{ content: "Paint", status: "completed" }] })),
      stored(toolResult("tool-2", "Saved", { tool_use_result: {} })),
      { type: "record-of-a-later-version", payload: {} },
      answer("The door is blue."),
      prompt("A prompt the user took back"),
      answer("An answer that went with it"),
      prompt("Paint the window", { parentUuid: "record-8" }),
      stored(toolUse("tool-3", "Bash", { command: "paint" })),
      prompt([{ type: "text", text: "[Request interrupted by user for tool use]" }]),
      { type: "system", subtype: "compact_boundary", parentUuid: null, logicalParentUuid: "record-13" },
      prompt("A summary for the model", { isCompactSummary: true }),
      prompt("Paint the roof"),
      answer("The usage limit is reached", { error: "rate_limit" }),
    ]),
    { type: "custom-title", customTitle: "Painting" },
  ]);

  const events = await readConversation(ID, fake.environment);
  const [failed] = events.slice(-1);
  assert.ok(failed?.type === "turnEnded" && failed.outcome === "failed" && failed.error.message === "The usage limit is reached");
  assert.deepEqual(events.slice(0, -1), [
    { type: "title", title: "Painting" },
    { type: "turnStarted", at: at(0) },
    { type: "userMessage", id: "record-0", text: "Paint the door", at: at(0) },
    { type: "thinking", partId: "record-1:0", text: "The color is open." },
    { type: "toolStarted", toolCallId: "tool-1", name: "AskUserQuestion" },
    { type: "toolInput", toolCallId: "tool-1", name: "AskUserQuestion", input: question },
    { type: "questionAsked", requestId: "tool-1", toolCallId: "tool-1", questions: [{ text: "Which color?", header: "Color", multiple: false, options: [] }] },
    { type: "questionClosed", requestId: "tool-1", answers: { "Which color?": "Blue" } },
    { type: "toolResult", toolCallId: "tool-1", text: "Blue", isError: false },
    { type: "userMessage", id: "queued-1", text: "Use two coats", at: at(4) },
    { type: "toolStarted", toolCallId: "tool-2", name: "TodoWrite" },
    { type: "toolInput", toolCallId: "tool-2", name: "TodoWrite", input: { todos: [{ content: "Paint", status: "completed" }] } },
    { type: "toolResult", toolCallId: "tool-2", text: "Saved", isError: false },
    { type: "todoList", items: [{ id: "1", text: "Paint", status: "completed" }] },
    { type: "text", partId: "record-8:0", text: "The door is blue." },
    { type: "turnEnded", outcome: "completed" },
    { type: "turnStarted", at: at(11) },
    { type: "userMessage", id: "record-11", text: "Paint the window", at: at(11) },
    { type: "toolStarted", toolCallId: "tool-3", name: "Bash" },
    { type: "toolInput", toolCallId: "tool-3", name: "Bash", input: { command: "paint" } },
    { type: "turnEnded", outcome: "cancelled" },
    { type: "turnStarted", at: at(16) },
    { type: "userMessage", id: "record-16", text: "Paint the roof", at: at(16) },
  ]);
  await assert.rejects(readConversation("../secret", fake.environment), { code: "session-not-found" });
});

test("a resumed session keeps its id, its title and its todo list", async (context) => {
  const fake = setup(context, {
    turns: [[toolUse("tool-2", "TaskUpdate", { taskId: "1", status: "completed" }), toolResult("tool-2", "Updated", { tool_use_result: { success: true } }), done]],
  });
  fake.store(ID, chain(fake.folder, [
    prompt("Paint the door"),
    stored(toolUse("tool-1", "TaskCreate", { subject: "Buy paint" })),
    stored(toolResult("tool-1", "Created", { tool_use_result: { task: { id: "1" } } })),
    answer("Noted."),
  ]));
  const { session, events, next } = await openSession(context, fake, { resume: ID });
  assert.deepEqual(events, [{ type: "title", title: "Paint the door" }]);
  assert.equal(session.id, ID);
  const { args } = fake.started();
  assert.equal(args[args.indexOf("--resume") + 1], ID);
  assert.ok(!args.includes("--session-id"));
  session.send("The paint is here");
  assert.deepEqual((await next("todoList")).items, [{ id: "1", text: "Buy paint", status: "completed" }]);
  await next("turnEnded");
  assert.equal(events.filter((event) => event.type === "title").length, 1);
});

test("a running session takes over the title that Claude Code saves", async (context) => {
  const fake = setup(context, { turns: [[done], [done]] });
  const { session, events, next } = await openSession(context, fake);
  session.send("Paint the door");
  fake.store(session.id, [{ type: "ai-title", aiTitle: "Door painting" }]);
  assert.equal((await next("title", 2)).title, "Door painting");
  session.send("Paint the window");
  await next("turnEnded", 2);
  await session.close();
  assert.equal(events.filter((event) => event.type === "title").length, 2);
});

test("the sessions of a folder are listed with title and time, newest first", async (context) => {
  const fake = setup(context);
  const other = path.join(path.dirname(fake.folder), "pro.ject");
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(2_000_000) } };
  fake.store("old", chain(fake.folder, [prompt([picture, { type: "text", text: "Describe the picture" }]), answer("A door.")]));
  fake.store("new", [...chain(fake.folder, [prompt("Paint the door", { timestamp: at(20) }), answer("Done.", { timestamp: at(30) })]), { type: "ai-title", aiTitle: "Door painting" }]);
  fake.store("empty", [{ type: "record-of-a-later-version" }]);
  fake.store("elsewhere", chain(other, [prompt("Another folder")]));

  assert.deepEqual(await listSessions(fake.folder, fake.environment), [
    { id: "new", title: "Door painting", folder: fake.folder, createdAt: at(20), updatedAt: at(30), isScripted: false },
    { id: "old", title: "Describe the picture", folder: fake.folder, createdAt: at(0), updatedAt: at(1), isScripted: false },
  ]);
  const [, , message] = await readConversation("old", fake.environment);
  assert.ok(message?.type === "userMessage" && message.text === "Describe the picture");
});
