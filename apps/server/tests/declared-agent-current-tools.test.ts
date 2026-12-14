import assert from "node:assert/strict";
import test from "node:test";
import { coordinatorRunId } from "../../../plugins/ragents.overseer/server/coordinator.ts";
import { startProductProfile } from "./fixtures/profile-agent-context.ts";

type Completion = {
  messages: { role: string; content: unknown }[];
  tools?: { function: { name: string } }[];
};

const toolNamesOf = (call: Completion) => (call.tools ?? []).map((tool) => tool.function.name).sort();
const isCoordinator = (call: Completion) => JSON.stringify(call.messages[0]).includes("global coordinator");

test("an existing run's declared agents follow the current declaration's tools after a restart", async (t) => {
  const requests: Completion[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assert.ok(request.url.endsWith("/chat/completions"), request.url);
    const call = JSON.parse(await request.text()) as Completion & { model: string };
    if (call.tools) requests.push(call);
    const last = call.messages.at(-1)!;
    const readsNote = call.tools && last.role === "user" && JSON.stringify(last.content).includes("Read the note.");
    const delta = readsNote
      ? { tool_calls: [{ index: 0, id: "read-note", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "note.md" }) } }] }
      : { content: call.tools ? "Done." : "ABSTAIN" };
    const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model: call.model,
      choices: [{ index: 0, delta, finish_reason: readsNote ? "tool_calls" : "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const fixture = await startProductProfile(t, ["model_list", "read"], { globalAgent: "assistant" });
  const coordinator = coordinatorRunId(null);
  for (const runId of ["existing-chat", coordinator]) {
    await (await fixture.provider.get(runId)).send("Hello.");
    await fixture.engine.scheduler.waitForIdle();
  }
  assert.deepEqual(requests.map((call) => [isCoordinator(call), toolNamesOf(call)]), [[false, ["model_list", "read"]], [true, ["read"]]]);
  const spawned = fixture.engine.runtime.events("existing-chat").find((event) => event.type === "agent.spawned");
  assert.ok(spawned?.type === "agent.spawned");
  assert.deepEqual(spawned.payload.toolNames, ["model_list", "read"]);

  requests.length = 0;
  const restarted = await fixture.reopen(["agent_spawn", "model_list", "write"]);
  const primary = restarted.engine.runtime.view("existing-chat").actors.find((actor) => actor.id === spawned.payload.agentId);
  assert.deepEqual(primary?.kind === "agent" ? [primary.toolNames, primary.exactTools] : null, [["agent_spawn", "model_list", "write"], true]);
  assert.deepEqual(restarted.engine.runtime.events("existing-chat").find((event) => event.type === "agent.spawned")?.payload, spawned.payload);
  await (await restarted.provider.get("existing-chat")).send("Read the note.");
  await restarted.engine.scheduler.waitForIdle();
  await (await restarted.provider.get(coordinator)).send("Hello again.");
  await restarted.engine.scheduler.waitForIdle();

  assert.deepEqual(requests.map((call) => [isCoordinator(call), toolNamesOf(call)]), [
    [false, ["agent_spawn", "model_list", "write"]],
    [false, ["agent_spawn", "model_list", "write"]],
    [true, ["write"]],
  ]);
  const failed = restarted.engine.runtime.events("existing-chat").find((event) => event.type === "tool.call.failed");
  assert.ok(failed?.type === "tool.call.failed");
  assert.deepEqual([failed.payload.name, failed.payload.error], ["read", "No function read is available to you."]);
  assert.ok(!restarted.engine.runtime.events("existing-chat").some((event) => event.type === "tool.call.completed"));
  assert.deepEqual(restarted.engine.runtime.view("existing-chat").turns.map((turn) => turn.status), ["completed", "completed"]);
  assert.deepEqual(restarted.engine.runtime.view(coordinator).turns.map((turn) => turn.status), ["completed", "completed"]);
});
