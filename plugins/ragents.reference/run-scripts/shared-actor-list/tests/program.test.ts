import assert from "node:assert/strict";
import test from "node:test";
import program from "../src/server.ts";
import { message, setupContext, start } from "./helpers.ts";

test("binds the list to the real list helper and assigns its first call", async () => {
  const { calls, context } = setupContext();
  await program.onStart!(start({ title: "Team breakfast", firstEntry: "Coffee" }), context);
  assert.deepEqual(calls.map((call) => call.name), ["model_list", "run_configure", "agent_spawn", "actor_program_activate", "actor_input", "actor_input"]);
  assert.equal((calls.find((call) => call.name === "agent_spawn")?.input as { tools: null }).tools, null);
  assert.deepEqual(calls.find((call) => call.name === "actor_program_activate")?.input, { name: "shared-list", actor: "@list-helper" });
  assert.deepEqual(calls.find((call) => call.name === "run_configure")?.input, { title: "Collection board: Team breakfast" });
  const assignment = calls.filter((call) => call.name === "actor_input")[0].input as { to: string; message: string };
  assert.equal(assignment.to, "@list-helper");
  assert.match(assignment.message, /append_to_list/);
  assert.match(assignment.message, /Coffee/);
  assert.deepEqual(context.state.read(), { built: true });
  const completedCalls = calls.length;
  await program.onStart!(start({}), context);
  await program.onInput!(message("Hello"), context);
  assert.equal(calls.length, completedCalls);
});

test("without parameters the board has an explicit title and first entry", async () => {
  const { calls, context } = setupContext();
  await program.onStart!(start({}), context);
  assert.deepEqual(calls.find((call) => call.name === "run_configure")?.input, { title: "Collection board: Shared list" });
  assert.match(JSON.stringify(calls), /Hello from the run script/);
});

test("uses the actually created handle in the room, and the main room's addresses for the coordinator", async () => {
  const { calls, context } = setupContext(undefined, "-2");
  await program.onStart!(start({}, "shared-actor-list-2"), context);
  assert.deepEqual(calls.find((call) => call.name === "actor_program_activate")?.input,
    { name: "shared-list", actor: "@list-helper-2" });
  const [assignment, briefing] = calls.filter((call) => call.name === "actor_input").map((call) => call.input as { to: string; message: string });
  assert.equal(assignment!.to, "@list-helper-2");
  assert.equal(briefing!.to, "chat-actor-id");
  assert.match(briefing!.message, /bound the program shared-actor-list-2\.shared-list to @shared-actor-list-2\.list-helper-2\./);
});
