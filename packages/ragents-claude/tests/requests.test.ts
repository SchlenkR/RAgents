import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeError, forSession } from "../src/index.ts";
import { done, openSession, permissionRequest, setup, toolResult, toolUse } from "./setup.ts";

const questions = {
  questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Blue", description: "Like the sky" }, { label: "Green", description: "Like grass" }] }],
};
const command = { command: "make report" };
const suggestion = { type: "addRules", destination: "localSettings", behavior: "allow", rules: [{ toolName: "Bash", ruleContent: "make report" }] };

test("answers and permission decisions reach Claude Code, also for the rest of the session", async (context) => {
  const fake = setup(context, {
    turns: [[
      permissionRequest("ask-1", "tool-1", "AskUserQuestion", questions),
      permissionRequest("ask-2", "tool-2", "Bash", command, { title: "Run make report", decision_reason: "Not allowed yet", permission_suggestions: [suggestion] }),
      permissionRequest("ask-3", "tool-3", "Bash", { command: "make clean" }, { default_to_no: true, suppress_always_allow_rule: true, permission_suggestions: [suggestion] }),
      permissionRequest("ask-4", "tool-4", "AskUserQuestion", questions),
      { type: "control_request", request_id: "ask-5", request: { subtype: "request_of_a_later_version" } },
      { waitFor: "ask-5" },
      done,
    ]],
  });
  const { session, events, next } = await openSession(context, fake);
  session.send("Make the report");

  assert.deepEqual(await next("questionAsked"), {
    type: "questionAsked",
    requestId: "ask-1",
    toolCallId: "tool-1",
    questions: [{ text: "Which color?", header: "Color", multiple: false, options: [{ label: "Blue", description: "Like the sky" }, { label: "Green", description: "Like grass" }] }],
  });
  session.answerQuestions("ask-1", { "Which color?": "Blue" });

  const asked = await next("permissionAsked");
  assert.deepEqual(asked, {
    type: "permissionAsked",
    requestId: "ask-2",
    toolCallId: "tool-2",
    toolName: "Bash",
    input: command,
    title: "Run make report",
    reason: "Not allowed yet",
    defaultToNo: false,
    suggestions: [suggestion],
  });
  assert.throws(() => session.answerQuestions("ask-2", {}), (error: ClaudeError) => error.code === "request-closed");
  session.decidePermission("ask-2", { allow: true, suggestions: forSession(asked.suggestions) });
  assert.throws(() => session.decidePermission("ask-2", { allow: true }), (error: ClaudeError) => error.code === "request-closed");

  const second = await next("permissionAsked", 2);
  assert.equal(second.defaultToNo, true);
  assert.deepEqual(second.suggestions, []);
  session.decidePermission("ask-3", { allow: false, message: "Keep the files" });

  await next("questionAsked", 2);
  session.dismissQuestions("ask-4");
  await next("turnEnded");

  assert.deepEqual(fake.answerTo("ask-1")?.response, { behavior: "allow", updatedInput: { ...questions, answers: { "Which color?": "Blue" } } });
  assert.deepEqual(fake.answerTo("ask-2")?.response, { behavior: "allow", updatedInput: command, updatedPermissions: [{ ...suggestion, destination: "session" }] });
  assert.deepEqual(fake.answerTo("ask-3")?.response, { behavior: "deny", message: "Keep the files" });
  assert.equal((fake.answerTo("ask-4")?.response as { behavior: string }).behavior, "deny");
  assert.equal(fake.answerTo("ask-5")?.subtype, "error");
  assert.deepEqual(events.filter((event) => event.type === "questionClosed" || event.type === "permissionClosed"), [
    { type: "questionClosed", requestId: "ask-1", answers: { "Which color?": "Blue" } },
    { type: "permissionClosed", requestId: "ask-2", allowed: true },
    { type: "permissionClosed", requestId: "ask-3", allowed: false },
    { type: "questionClosed", requestId: "ask-4" },
  ]);
});

test("a cancelled turn withdraws its open request and the session goes on", async (context) => {
  const fake = setup(context, {
    turns: [
      [
        toolUse("tool-1", "Bash", command),
        { ...permissionRequest("ask-1", "tool-1", "Bash", command), open: true },
        { waitForInterrupt: true },
        { type: "control_cancel_request", request_id: "ask-1" },
        toolResult("tool-1", "Interrupted"),
        { type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_tools", usage: {} },
      ],
      [done],
    ],
  });
  const { session, next } = await openSession(context, fake);
  session.send("Make the report");
  await next("permissionAsked");
  await session.cancel();
  assert.deepEqual(await next("turnEnded"), { type: "turnEnded", outcome: "cancelled" });
  assert.deepEqual(await next("permissionClosed"), { type: "permissionClosed", requestId: "ask-1", allowed: false });
  session.send("Leave it");
  assert.equal((await next("turnEnded", 2)).outcome, "completed");
});

test("model and permission mode change within the session, and a refusal keeps its reason", async (context) => {
  const accepting = setup(context, { turns: [[{ type: "system", subtype: "status", permissionMode: "plan" }, done]] });
  const { session, next } = await openSession(context, accepting);
  assert.deepEqual(session.capabilities.models.map((model) => [model.id, model.effortLevels]), [["large", ["low", "high"]], ["small", []]]);
  assert.ok(session.capabilities.permissionModes.some((mode) => mode.id === "plan"));
  await session.setModel("small");
  await session.setPermissionMode("plan");
  assert.deepEqual(accepting.received().slice(-2).map((message) => message.request),
    [{ subtype: "set_model", model: "small" }, { subtype: "set_permission_mode", mode: "plan" }]);
  session.send("Plan it");
  assert.equal((await next("permissionModeChanged")).mode, "plan");

  const refusing = await openSession(context, setup(context, { refuse: { set_model: "Unknown model", set_max_thinking_tokens: "Unknown request" }, turns: [[done]] }));
  await assert.rejects(refusing.session.setModel("huge"), { code: "refused", message: "Unknown model" });
  refusing.session.send("Go on");
  assert.equal((await refusing.next("turnEnded")).outcome, "completed");
});
