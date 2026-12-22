import assert from "node:assert/strict";
import test from "node:test";
import { assistant, done, openSession, setup, toolResult, toolUse, usage } from "./setup.ts";

const stream = (event: Record<string, unknown>) => ({ type: "stream_event", event, parent_tool_use_id: null });

test("a session streams several turns from one unmodified process", async (context) => {
  const fake = setup(context, {
    turns: [
      [
        stream({ type: "message_start", message: { id: "message-1" } }),
        stream({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "A greeting is enough." } }),
        stream({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "I write " } }),
        stream({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "the file." } }),
        assistant([{ type: "thinking", thinking: "A greeting is enough." }]),
        assistant([{ type: "text", text: "I write the file." }]),
        stream({ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "tool-1", name: "Write", input: {} } }),
        toolUse("tool-1", "Write", { file_path: "/project/hello.txt", content: "Hello\nWorld\n" }),
        toolResult("tool-1", "File created", { tool_use_result: { type: "create", structuredPatch: [] } }),
        done,
      ],
      [
        { raw: "a line that is not JSON" },
        { type: "message_of_a_later_version", value: 1 },
        { type: "system", subtype: "news_of_a_later_version" },
        assistant([{ type: "block_of_a_later_version" }, { type: "text", text: "Changed." }], { uuid: "answer-2", message: undefined }),
        toolUse("tool-2", "Edit", { file_path: "/project/hello.txt", old_string: "Hello", new_string: "Bye" }),
        toolResult("tool-2", "File edited", { tool_use_result: { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-Hello", "+Bye"] }] } }),
        done,
      ],
    ],
  });
  const { session, events, next } = await openSession(context, fake, { model: "large", permissionMode: "acceptEdits" });

  const first = session.send("Write a greeting\nin a file");
  await next("turnEnded");
  assert.deepEqual(events.map((event) => event.type === "turnStarted" ? { ...event, at: "" } : event), [
    { type: "title", title: "Write a greeting" },
    { type: "permissionModeChanged", mode: "default" },
    { type: "turnStarted", at: "", model: "large" },
    { type: "userMessage", id: first, text: "Write a greeting\nin a file", at: "2030-01-01T10:00:00.000Z" },
    { type: "thinking", partId: "message-1:0", text: "A greeting is enough." },
    { type: "text", partId: "message-1:1", text: "I write " },
    { type: "text", partId: "message-1:1", text: "the file." },
    { type: "toolStarted", toolCallId: "tool-1", name: "Write" },
    { type: "toolInput", toolCallId: "tool-1", name: "Write", input: { file_path: "/project/hello.txt", content: "Hello\nWorld\n" } },
    { type: "toolResult", toolCallId: "tool-1", text: "File created", isError: false },
    {
      type: "fileChanged",
      toolCallId: "tool-1",
      change: { path: "/project/hello.txt", kind: "created", hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ["+Hello", "+World"] }] },
    },
    { type: "turnEnded", outcome: "completed", usage },
  ]);

  const before = events.length;
  session.send("Change it");
  await next("turnEnded", 2);
  assert.deepEqual(events.slice(before).map((event) => event.type),
    ["turnStarted", "userMessage", "toolStarted", "toolInput", "toolResult", "fileChanged", "turnEnded"]);
  assert.deepEqual((await next("fileChanged", 2)).change, {
    path: "/project/hello.txt",
    kind: "modified",
    hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-Hello", "+Bye"] }],
  });

  await session.close();
  const { args, folder, todoTools } = fake.started();
  assert.equal(fake.received().filter((message) => message.pid !== undefined).length, 1);
  assert.equal(folder, fake.folder);
  assert.equal(todoTools, "1");
  assert.equal(args[args.indexOf("--session-id") + 1], session.id);
  assert.equal(args[args.indexOf("--model") + 1], "large");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "acceptEdits");
  assert.ok(!args.includes("--bare"));
  assert.deepEqual(events.at(-1), { type: "closed" });
  assert.doesNotMatch(JSON.stringify([events, session.capabilities]), /alice|Organization/);
});

test("todos and subagents are reported, also when Claude Code continues on its own", async (context) => {
  const inner = { parent_tool_use_id: "tool-3" };
  const fake = setup(context, {
    turns: [
      [
        toolUse("tool-1", "TaskCreate", { subject: "Read the notes" }),
        toolResult("tool-1", "Created", { tool_use_result: { task: { id: "1", subject: "Read the notes" } } }),
        toolUse("tool-2", "TaskUpdate", { taskId: "1", status: "in_progress" }),
        toolResult("tool-2", "Updated", { tool_use_result: { success: true, taskId: "1" } }),
        toolUse("tool-3", "Agent", { description: "Read notes", prompt: "Read them" }),
        { type: "system", subtype: "task_started", task_id: "agent-1", tool_use_id: "tool-3", subagent_type: "reader", description: "Read notes", is_backgrounded: true },
        { type: "system", subtype: "task_started", task_id: "shell-1", description: "A command, not a subagent" },
        toolUse("tool-4", "Read", { file_path: "/project/notes.txt" }, inner),
        toolResult("tool-4", "Buy milk", inner),
        { type: "system", subtype: "task_progress", task_id: "agent-1", description: "Reading notes.txt" },
        toolResult("tool-3", "Started"),
        done,
        { type: "system", subtype: "task_notification", task_id: "agent-1", status: "completed", summary: "The notes say: buy milk" },
        { type: "system", subtype: "init", model: "large", permissionMode: "default" },
        assistant([{ type: "text", text: "You need milk." }], { uuid: "answer-2" }),
        done,
      ],
    ],
  });
  const { session, events, next } = await openSession(context, fake);
  session.send("What do the notes say?");
  await next("turnEnded", 2);

  assert.deepEqual((await next("todoList", 1)).items, [{ id: "1", text: "Read the notes", status: "pending" }]);
  assert.deepEqual((await next("todoList", 2)).items, [{ id: "1", text: "Read the notes", status: "in_progress" }]);
  assert.deepEqual(events.filter((event) => event.type.startsWith("subagent")), [
    { type: "subagentStarted", subagentId: "agent-1", toolCallId: "tool-3", name: "reader", description: "Read notes", background: true },
    { type: "subagentProgress", subagentId: "agent-1", description: "Reading notes.txt" },
    { type: "subagentEnded", subagentId: "agent-1", status: "completed", summary: "The notes say: buy milk" },
  ]);
  assert.deepEqual(events.filter((event) => "parentToolCallId" in event).map((event) => event.type), ["toolStarted", "toolInput", "toolResult"]);
  assert.equal(events.filter((event) => event.type === "turnStarted").length, 2);
  assert.deepEqual(await next("text"), { type: "text", partId: "answer-2:0", text: "You need milk." });
});

test("a cleared conversation goes on under its new id", async (context) => {
  const fake = setup(context, { turns: [[{ type: "system", subtype: "init", session_id: "11111111-0000-4000-8000-000000000001" }, done], [done]] });
  const { session, next } = await openSession(context, fake);
  session.send("/clear");
  await next("turnEnded");
  assert.equal((await next("sessionReplaced")).sessionId, session.id);
  assert.equal(session.id, "11111111-0000-4000-8000-000000000001");
  session.send("A new topic");
  assert.equal((await next("title", 2)).title, "A new topic");
});
