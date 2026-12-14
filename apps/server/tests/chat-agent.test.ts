import assert from "node:assert/strict";
import test from "node:test";
import { Journal, Orchestration, StaticModelCatalog, type CatalogModel } from "@ragents/engine";
import { allGrants, executionFor, testServices } from "../../../packages/ragents/tests/support.ts";
import { chatModelSelection, currentAgentEquipment, isChatAgent } from "../src/ragents/chat-agent.ts";

const fixture = () => {
  const services = testServices();
  const journal = new Journal(":memory:", services);
  const runtime = new Orchestration(journal, services);
  let view = runtime.createRun({ commandId: "create" }, { agent: "builder", title: "Builder roles", ownerHandle: "owner", ownerDisplayName: "Owner" });
  const spawn = (handle: string, commandId: string) => {
    view = runtime.spawnAgent({ actorId: view.ownerId, commandId }, view.id, {
      handle, ...(handle === "run-builder" ? { definition: "builder" } : {}), displayName: handle, prompt: `Own ${handle} prompt.`,
      execution: executionFor(handle, { profile: "agent" }), grants: allGrants(), toolNames: null,
    });
    return view.actors.find((actor) => actor.handle === handle)!;
  };
  const builder = spawn("run-builder", "builder");
  const specialist = spawn("coordinator", "spawn-specialist");
  view = runtime.selectPrimaryActor({ actorId: view.ownerId, commandId: "primary-specialist" }, view.id, specialist.id);
  return { services, journal, runtime, view, builder, specialist };
};

test("the starting agent definition survives primary handover, forks and journal replay without handle inference", () => {
  const setup = fixture();
  const replay = new Journal(":memory:", setup.services);
  try {
    assert.equal(isChatAgent(setup.runtime.state(setup.view.id), setup.builder.id), true);
    assert.equal(isChatAgent(setup.runtime.state(setup.view.id), setup.specialist.id), false);
    const fork = setup.runtime.forkRun({ commandId: "fork" }, setup.view.id, setup.view.revision);
    const nested = setup.runtime.forkRun({ commandId: "nested-fork" }, fork.id, fork.revision);
    for (const view of [setup.view, fork, nested]) {
      assert.equal(view.agent, "builder");
      assert.equal(view.primaryActorId, setup.specialist.id);
      assert.equal(isChatAgent(setup.runtime.state(view.id), setup.builder.id), true);
      assert.equal(isChatAgent(setup.runtime.state(view.id), setup.specialist.id), false);
    }
    replay.adopt(setup.journal.records(nested.id));
    const restored = new Orchestration(replay, setup.services);
    assert.equal(isChatAgent(restored.state(nested.id), setup.builder.id), true);
    assert.equal(isChatAgent(restored.state(nested.id), setup.specialist.id), false);
  } finally {
    replay.close();
    setup.journal.close();
  }
});

test("a stored chat model selection keeps its provider when the profile no longer configures it", () => {
  const modelList: CatalogModel[] = [{ driver: "agent", provider: "current", model: "shared-model", label: "shared-model", thinking: ["off"] }];
  const catalog = Object.assign(new StaticModelCatalog(modelList, [{ name: "coordinator", description: "Coordinator", driver: "agent",
    provider: "current", model: "shared-model", thinking: "off", turnTimeoutMs: null, isolateWorkspace: false }]), { modelList });
  const agent = "coordinator";
  const spawned = { provider: "removed", model: "shared-model", thinking: "off" as const };
  assert.deepEqual(chatModelSelection(catalog, agent, { model: "shared-model", thinking: "off" }, spawned), spawned);
  assert.deepEqual(chatModelSelection(catalog, agent, { model: "removed-model", thinking: "off" }, spawned), { ...spawned, model: "removed-model" });
});

test("the default tool and capability limits follow only the undeclared primary actor", (t) => {
  const defaultAgent = { name: "assistant", tools: ["read"], capabilities: ["workspace.use", "script.start"] as const, prompt: () => "" };
  const services = { ...testServices(), resolveAgent: currentAgentEquipment([defaultAgent], defaultAgent, () => null) };
  const journal = new Journal(":memory:", services);
  t.after(() => journal.close());
  const runtime = new Orchestration(journal, services);
  const run = runtime.createRun({ commandId: "create" }, { title: "Chat", ownerHandle: "user", ownerDisplayName: "User" });
  const grants = allGrants(false);
  const actors = ["assistant", "worker"].map((handle) => {
    const view = runtime.spawnAgent({ actorId: run.ownerId, commandId: handle }, run.id, {
      handle, displayName: handle, prompt: handle, execution: executionFor(handle, { profile: "agent" }), grants, toolNames: null,
    });
    return view.actors.find((actor) => actor.handle === handle)!;
  });
  for (const primary of actors) {
    const view = runtime.selectPrimaryActor({ actorId: run.ownerId, commandId: `primary:${primary.id}` }, run.id, primary.id);
    for (const actor of view.actors.filter((actor) => actor.kind === "agent")) {
      assert.equal(isChatAgent(runtime.state(run.id), actor.id), actor.id === primary.id);
      assert.deepEqual(actor.grants, actor.id === primary.id ? grants.filter((grant) => grant.capability === "workspace.use") : grants);
      assert.deepEqual(actor.toolNames, actor.id === primary.id ? ["read"] : null);
      assert.equal(actor.exactTools, actor.id === primary.id ? true : undefined);
    }
  }
});
