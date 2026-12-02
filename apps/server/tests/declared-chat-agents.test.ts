import assert from "node:assert/strict";
import test from "node:test";
import { AgentLoopDriver, MethodContributionRegistry, type RunView, type TurnRequest } from "@ragents/engine";
import { noUsage } from "../../../packages/ragents/tests/support.ts";
import { startProductProfile } from "./fixtures/profile-agent-context.ts";
import { coreSources, dispatchMethod } from "./rpc-fixture.ts";

test("chat creation, delegated definitions and prompt readers use the selected agent", async (t) => {
  const fixture = await startProductProfile(t, ["agent_spawn", "read"]);
  const { coreMethods } = await import("../src/api/core-methods.ts");
  const rpcFor = ({ engine, provider }: Pick<typeof fixture, "engine" | "provider">) => {
    const methods = new MethodContributionRegistry();
    methods.register("host", [...coreMethods({ ...coreSources({}), sessions: provider, plugins: provider.plugins }), ...engine.methods]);
    return (method: string, input: unknown) => dispatchMethod(methods, method, input);
  };
  const rpc = rpcFor(fixture);
  const { engine, provider } = fixture;
  provider.plugins.prompts.register("test.instructions", [
    { id: "reader", order: 20, requiresTools: ["read"], render: ({ agent }) => `Prompt reader is ${agent ?? "explicit"}.` },
    { id: "run", order: 21, requiresTools: ["read"], render: () => "",
      renderForRun: (id, _stable, context) => `Run ${id} renders for ${context?.agent ?? "explicit"}.` },
    { id: "spawner", order: 22, requiresTools: ["agent_spawn"], render: () => "Spawning is available." },
  ]);

  const turns = new Map<string, TurnRequest<"agent">>();
  t.mock.method(AgentLoopDriver.prototype, "runTurn", async (request: TurnRequest<"agent">) => {
    turns.set(request.input.content, request);
    if (request.input.content === "Delegate.") {
      const spawn = { name: "delegate", description: "Reads a file", profile: "agent:reader", tools: null };
      await assert.rejects(request.invoke("unknown", "agent_spawn", { ...spawn, profile: "agent:unknown" }), /[Uu]nknown agent/);
      await request.invoke("delegate", "agent_spawn", { ...spawn, prompt: "Read a file." });
      await request.invoke("explicit", "agent_spawn", {
        name: "explicit", description: "Inspects a file", profile: "assistant", tools: ["read"], exactTools: true,
        instructions: "Inspect the file carefully.", prompt: "Inspect a file.",
      });
    }
    return { failure: null, usage: noUsage() };
  });
  const send = async (runId: string, text: string, agent?: string) => {
    await rpc("ragents.chat.send", { runId, text, ...(agent === undefined ? {} : { agent }) });
    await engine.scheduler.waitForIdle();
  };
  assert.deepEqual(await rpc("ragents.agents.list", {}), {
    defaultAgent: "assistant", agents: [{ name: "assistant", label: "Assistant" }, { name: "reader" }],
  });
  await assert.rejects(send("unknown-agent", "Start.", "missing"), /Unknown agent missing/);
  assert.equal(await rpc("ragents.runs.view", { runId: "unknown-agent" }), null);

  await (await provider.get("name-collision")).send("Hello.", undefined, undefined, { id: "Assistant", label: "Owner" });
  await engine.scheduler.waitForIdle();
  const collision = engine.runtime.view("name-collision");
  assert.equal(collision.agent, "assistant");
  assert.equal(collision.actors.find((actor) => actor.id === collision.primaryActorId)?.handle, "assistant-1");

  await send("default-agent", "Delegate.");
  await send("named-agent", "Start.", "reader");
  const named = await rpc("ragents.runs.view", { runId: "named-agent" }) as RunView;
  const namedActor = named.actors.find((actor) => actor.id === named.primaryActorId)!;
  assert.equal(named.agent, "reader");
  assert.equal(namedActor.handle, "reader");
  assert.deepEqual(namedActor.grants.map((grant) => grant.capability).sort(), ["script.start", "workspace.use"]);
  const view = await rpc("ragents.runs.view", { runId: "default-agent" }) as RunView;
  assert.equal(view.agent, "assistant");
  assert.equal(view.actors.find((actor) => actor.id === view.primaryActorId)?.displayName, "Assistant");
  const delegate = view.actors.find((actor) => actor.handle === "delegate");
  assert.ok(delegate?.kind === "agent");
  assert.equal(delegate.definition, "reader");
  assert.deepEqual(delegate.grants.map((grant) => grant.capability), ["workspace.use"]);
  assert.deepEqual(view.turns.map((turn) => turn.status), ["completed", "completed", "completed"]);
  for (const [input, name, model, thinking, tools] of [
    ["Delegate.", "assistant", "assistant", "off", ["agent_spawn", "read"]],
    ["Start.", "reader", "reasoner", "low", ["read"]],
    ["Read a file.", "reader", "reasoner", "low", ["read"]],
    ["Inspect a file.", "explicit", "assistant", "off", ["read"]],
  ] as const) {
    const turn = turns.get(input)!;
    assert.deepEqual([turn.selection.model, turn.selection.thinking], [model, thinking], input);
    assert.deepEqual(turn.tools.map((tool) => tool.name).sort(), tools, input);
    assert.ok(turn.systemPrompt.includes(`Prompt reader is ${name}.`));
    assert.ok(turn.systemPrompt.includes(`Run ${turn.runId} renders for ${name}.`));
    assert.equal(turn.systemPrompt.includes("Spawning is available."), name === "assistant");
    if (name === "reader") assert.match(turn.systemPrompt, /Read a note\./);
    if (name === "explicit") assert.match(turn.systemPrompt, /Inspect the file carefully\./);
  }

  engine.runtime.selectPrimaryActor({ actorId: view.ownerId, commandId: "handover" }, view.id, delegate.id);
  const current = engine.runtime.view(view.id);
  await engine.scheduler.stop();
  const fork = engine.runtime.forkRun({ commandId: "fork" }, view.id, current.revision);
  await assert.rejects(send(view.id, "Change.", "reader"), /fixed at creation/);
  assert.equal(engine.runtime.view(view.id).revision, current.revision);

  const reopened = await fixture.reopen();
  const restored = rpcFor(reopened);
  const listed = await restored("ragents.runs.list", {}) as { id: string; agent: string | null }[];
  for (const id of [view.id, fork.id]) {
    const replay = await restored("ragents.runs.view", { runId: id }) as RunView;
    assert.equal(replay.primaryActorId, delegate.id);
    assert.equal(replay.agent, "assistant");
    assert.equal(listed.find((entry) => entry.id === id)?.agent, "assistant");
  }
  assert.equal(listed.find((entry) => entry.id === named.id)?.agent, "reader");
  assert.ok(!listed.some((entry) => entry.id === "unknown-agent"));
});
