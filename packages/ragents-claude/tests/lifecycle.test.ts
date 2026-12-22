import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { findClaude, readCapabilities } from "../src/index.ts";
import { assistant, done, openSession, runs, setup, toolUse } from "./setup.ts";

test("closing ends the process, even in a turn and even if it does not listen", async (context) => {
  const fake = setup(context, { stubborn: true, turns: [[toolUse("tool-1", "Bash", { command: "sleep 100" }), { waitForInterrupt: true }]] });
  const { session, events, next } = await openSession(context, fake);
  session.send("Wait");
  await next("toolInput");
  const { pid } = fake.started();
  assert.ok(runs(pid));
  await Promise.all([session.close(), session.close()]);
  assert.ok(!runs(pid));
  assert.deepEqual(events.slice(-2), [{ type: "turnEnded", outcome: "cancelled" }, { type: "closed" }]);
  assert.throws(() => session.send("Hello?"), { code: "stopped" });
});

test("a crash ends the turn with its cause and without keys", async (context) => {
  const fake = setup(context, { turns: [[{ exit: 3, stderr: "Out of memory near sk-ant-example-000" }]] });
  const { session, events, next } = await openSession(context, fake);
  session.send("Work");
  const { error } = await next("closed");
  assert.equal(error?.code, "stopped");
  assert.match(error?.message ?? "", /exit code 3: Out of memory near \[removed\].*Open the session again/);
  assert.deepEqual(events.at(-2), { type: "turnEnded", outcome: "failed", error });
  await assert.rejects(session.cancel(), { code: "stopped" });
});

test("a missing login names the way to log in, and other failures keep their text", async (context) => {
  const fake = setup(context, {
    turns: [
      [assistant([{ type: "text", text: "Not logged in" }], { error: "authentication_failed" }), { ...done, is_error: true, result: "Not logged in" }],
      [{ ...done, is_error: true, result: "The usage limit is reached" }],
    ],
  });
  const { session, events, next } = await openSession(context, fake);
  session.send("Hello");
  const first = await next("turnEnded");
  assert.ok(first.outcome === "failed" && first.error.code === "not-logged-in" && first.error.message.includes("Run claude in a terminal"));
  assert.ok(!events.some((event) => event.type === "text"));
  session.send("Again");
  const second = await next("turnEnded", 2);
  assert.ok(second.outcome === "failed" && second.error.code === "turn-failed" && second.error.message === "The usage limit is reached");
});

test("a failed start says what is wrong", async (context) => {
  const broken = setup(context, { start: { stderr: "The settings file is broken" } });
  await assert.rejects(openSession(context, broken), { code: "start-failed", message: "Claude Code could not start: exit code 1: The settings file is broken" });

  const fake = setup(context);
  await assert.rejects(openSession(context, fake, { folder: path.join(fake.folder, "missing") }), { code: "folder-not-found" });
  await assert.rejects(openSession(context, fake, { resume: "22222222-0000-4000-8000-000000000002" }), { code: "session-not-found" });
  assert.deepEqual(fake.received(), []);

  const gone = setup(context, { start: { result: { type: "result", is_error: true, startup_failure_reason: "resume_target_not_found", errors: ["No conversation found"] } } });
  gone.store("33333333-0000-4000-8000-000000000003", [{ type: "user", uuid: "a", message: { content: "Hello" } }]);
  await assert.rejects(openSession(context, gone, { resume: "33333333-0000-4000-8000-000000000003" }), { code: "session-not-found", message: "No conversation found" });
});

test("claude is found on PATH or at the given path", async (context) => {
  const { environment, folder } = setup(context);
  const program = path.join(environment.PATH, "claude");
  assert.equal(await findClaude(undefined, { PATH: [folder, environment.PATH].join(path.delimiter) }), program);
  assert.equal(await findClaude(program, {}), program);
  await assert.rejects(findClaude(undefined, { PATH: folder }), { code: "claude-not-found", message: /not found on PATH/ });
  await assert.rejects(findClaude(path.join(folder, "claude"), environment), { code: "claude-not-found", message: /not an executable file/ });
});

test("the capabilities can be read without keeping a session", async (context) => {
  const fake = setup(context);
  const capabilities = await readCapabilities({ folder: fake.folder, environment: fake.environment });
  assert.equal(capabilities.version, "2.1.999");
  assert.deepEqual(capabilities.commands, [{ name: "compact", description: "Shorten the conversation" }]);
  assert.ok(!runs(fake.started().pid));
});
