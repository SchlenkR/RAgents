import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createAccessContext } from "../../../packages/ragents/src/access";
import { webPlugin } from "../../../plugins/ragents.todo/web/index.ts";
import type { TodoItem } from "../../../plugins/ragents.todo/contract.ts";
import { PluginRegistry, type SessionContext, type SessionNavigation } from "../src/PluginRegistry.tsx";
import type { RunActor, RunView } from "../src/run-view.ts";

const at = "2026-12-20T10:00:00Z";
const actor = (id: string): RunActor => ({ id, kind: "agent", handle: id, displayName: id, grants: [], createdAt: at, lifecycle: { kind: "idle", since: at } });
const item = (content: string, status: TodoItem["status"]): TodoItem => ({ content, status, activeForm: `${content} now` });
const viewWith = (lists: Record<string, readonly TodoItem[]>): RunView => ({
  id: "run", revision: 1, title: "Run", ownerId: "owner", primaryActorId: "coordinator", createdAt: at, forkedFrom: null,
  actors: ["helper", "coordinator", "idle"].map(actor), inputs: [], turns: [], subscriptions: [], actions: [], artifacts: [],
  pluginStates: Object.entries(lists).map(([actorId, todos]) => ({ pluginId: "ragents.todo", scope: { kind: "actor" as const, actorId }, state: { todos }, updatedAt: at })),
});

const registry = new PluginRegistry({ brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [], plugins: [webPlugin] });
const reader = createAccessContext({ enabled: true, user: { id: "reader", label: "Reader", rights: ["runs.read"] } });
const navigation: SessionNavigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined };
const tabOf = (runView: RunView) => {
  const session = { session: { id: "run" }, runView } as unknown as SessionContext;
  const tab = registry.availableTabs(session, reader)[0];
  const context = { active: true, navigation, selection: undefined, session };
  return tab && { tab, panel: renderToStaticMarkup(createElement(tab.Panel, context)), badge: renderToStaticMarkup(createElement(tab.Badge!, context)) };
};

test("a reader opens every to-do list of the run from the rail as soon as one exists", () => {
  assert.equal(tabOf(viewWith({})), undefined);
  assert.equal(tabOf(viewWith({ coordinator: [] })), undefined);

  const steps = Array.from({ length: 14 }, (_, index) => item(`Step ${index + 1}`, index === 0 ? "completed" : index === 1 ? "in_progress" : "pending"));
  const open = tabOf(viewWith({ helper: [item("Read the log", "completed")], coordinator: steps }))!;
  assert.equal(open.tab.label, "To-do");
  assert.ok(open.panel.indexOf("@coordinator") < open.panel.indexOf("@helper"), "the primary actor's list comes first");
  assert.doesNotMatch(open.panel, /@idle/);
  assert.match(open.panel, /1\/14/);
  assert.match(open.panel, /Step 2 now/);
  assert.match(open.panel, /Step 14/);
  assert.doesNotMatch(open.panel, /more/);
  assert.match(open.badge, /13 open/);

  const done = tabOf(viewWith({ coordinator: [item("Step 1", "completed")] }))!;
  assert.match(done.panel, /1\/1/);
  assert.equal(done.badge, "");
});
