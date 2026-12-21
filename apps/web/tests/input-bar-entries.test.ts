import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PendingAction } from "@schlenkr/quassel";
import { ChatStepsProvider, defaultChatDisplayPolicy, inputBarFor, PluginRegistry, PluginSessionProviders, useActionDescriber, type InputBarEntryContext, type SessionContext, type SessionNavigation, type WebPlugin } from "../src/PluginRegistry.tsx";

const navigation: SessionNavigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined };
const session = { session: { id: "run" } } as unknown as SessionContext;
const context: InputBarEntryContext = { actorId: "coordinator", navigation, session };

const registryOf = (...plugins: WebPlugin[]) => new PluginRegistry({ brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [], plugins });

test("input bar contributions are ordered by their order and their id, and every id exists once", () => {
  const registry = registryOf(
    { id: "a", inputBarEntries: [{ id: "a.late", order: 300, entry: () => undefined }, { id: "a.tie", order: 100, entry: () => undefined }] },
    { id: "b", inputBarEntries: [{ id: "b.first", order: 50, entry: () => undefined }, { id: "b.tie", order: 100, entry: () => undefined }] },
  );
  assert.deepEqual(registry.inputBarEntries.map((entry) => entry.id), ["b.first", "a.tie", "b.tie", "a.late"]);
  const twice = { id: "x.entry", order: 1, entry: () => undefined };
  assert.throws(() => registryOf({ id: "x", inputBarEntries: [twice, twice] }), /Input bar entry registered twice: x\.entry/);
  assert.deepEqual(registryOf({ id: "plain" }).inputBarEntries, []);
});

test("the host adds the id and the order of a contribution, passes the chat's actor and leaves out entries that return nothing", () => {
  const seen: string[] = [];
  const registry = registryOf({
    id: "p",
    inputBarEntries: [
      { id: "p.changes", order: 200, entry: ({ actorId }) => { seen.push(actorId); return { label: "Changes", count: 3, summary: "release-notes.md", content: "list" }; } },
      { id: "p.none", order: 100, entry: () => undefined },
      { id: "p.question", order: 300, entry: () => ({ label: "Question", attention: true, content: "form" }) },
    ],
  });
  const entries = inputBarFor(registry.inputBarEntries, context);
  assert.deepEqual(seen, ["coordinator"]);
  assert.deepEqual(entries.map(({ id, order, label, count, summary, attention }) => ({ id, order, label, count, summary, attention })), [
    { id: "p.changes", order: 200, label: "Changes", count: 3, summary: "release-notes.md", attention: undefined },
    { id: "p.question", order: 300, label: "Question", count: undefined, summary: undefined, attention: true },
  ]);
});

test("the display of an action names its entry in the bar, other actions stay generic", () => {
  const registry = registryOf({
    id: "ragents.example",
    actionViews: [{ owner: "ragents.example", View: () => null, describe: (action) => ({ label: "Approval", count: (action.payload as { steps: number }).steps }) }],
  });
  const action = (owner: string | null): PendingAction => ({ actionId: "a1", owner, payload: { steps: 2 } });
  function Described({ owner }: { owner: string | null }) {
    const description = useActionDescriber()(action(owner), "Run the build?");
    return createElement("p", null, description ? `${description.label} ${description.count}` : "none");
  }
  const render = (owner: string | null) => renderToStaticMarkup(createElement(ChatStepsProvider, { policy: defaultChatDisplayPolicy },
    createElement(PluginSessionProviders, { navigation, registry, session }, createElement(Described, { owner }))));
  assert.equal(render("ragents.example"), "<p>Approval 2</p>");
  assert.equal(render("ragents.other"), "<p>none</p>");
  assert.equal(render(null), "<p>none</p>");
});
