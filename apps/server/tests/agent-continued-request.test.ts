import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { capabilityNames, firstHandCapabilities } from "@ragents/engine";
import { runWorkspaceProviderToken } from "../src/ragents/host-services.ts";
import { modelStartOptionId } from "../src/ragents/start-option-state.ts";
import { startProductProfile } from "./fixtures/profile-agent-context.ts";

test("a chat journal without an agent preserves the continued model request", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assert.ok(request.url.endsWith("/chat/completions"), request.url);
    const body = await request.text();
    const { model, tools } = JSON.parse(body);
    if (tools) requests.push(body);
    const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model,
      choices: [{ index: 0, delta: { content: tools ? "Ready." : "ABSTAIN" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const { engine, provider, reopen } = await startProductProfile(t, ["model_list"], { suffix: "Keep replies brief." });
  const runId = "legacy-chat";
  const run = engine.runtime.createRun({ commandId: `run:${runId}` }, { runId, title: "Chat", ownerHandle: "user", ownerDisplayName: "User" });
  const prompt = "Original instructions.\n\nKeep replies brief.";
  const spawned = engine.runtime.spawnAgent({ actorId: run.ownerId, commandId: `coordinator:${runId}:${run.revision}` }, runId, {
    handle: "coordinator", displayName: "Coordinator", prompt, toolNames: null,
    execution: { driver: { kind: "agent", config: { provider: "example", model: "assistant", thinking: "off" } }, workspacePath: null, turnTimeoutMs: 3_600_000 },
    grants: capabilityNames.map((capability) => ({ capability, scope: { kind: "run" }, delegable: !firstHandCapabilities.includes(capability) })),
  });
  const actor = spawned.actors.find((entry) => entry.kind === "agent")!;
  engine.runtime.selectPrimaryActor({ actorId: run.ownerId, commandId: "select-primary" }, runId, actor.id);
  await provider.plugins.service(runWorkspaceProviderToken)(runId);
  await (await provider.get(runId)).send("Hello.");
  await engine.scheduler.waitForIdle();
  await provider.selectStartOption(runId, modelStartOptionId, { model: "reasoner", thinking: "low" }, null);

  const restarted = await reopen();
  assert.equal(restarted.engine.runtime.view(runId).agent, null);
  await (await restarted.provider.get(runId)).send("Continue.");
  await restarted.engine.scheduler.waitForIdle();
  assert.equal(requests.length, 2);
  const continued = requests[1]!;
  const call = JSON.parse(continued);
  assert.deepEqual(call.tools.map((tool: { function: { name: string } }) => tool.function.name), ["model_list"]);
  assert.equal(call.messages[0].content[0].text, prompt);
  assert.deepEqual([call.model, call.reasoning], ["reasoner", { effort: "low" }]);
  // The full continuation body captured with the 0.1.82 profile keys.
  assert.equal(createHash("sha256").update(continued).digest("hex"), "c5643521b3839c574e55c7bb3a34ea6e049ae296e5345154552eceaa1a9a6d46");
});
