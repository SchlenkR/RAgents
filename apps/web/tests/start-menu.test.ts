import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createAccessContext, unrestrictedAccess } from "../../../packages/ragents/src/access.ts";
import { PluginRegistry, type StartEntry } from "../src/PluginRegistry.tsx";
import { connectionEntriesOf, StartMenu } from "../src/StartMenu.tsx";
import type { ConnectionEntry } from "../src/panel/contract.ts";

const entry = (id: string, kind: "skill" | "script", category: string, guided = false): ConnectionEntry =>
  ({ id, title: id, description: `Description ${id}`, kind, category, ...(guided ? { guided: true } : {}) });
const entries = [entry("board", "skill", "Mini-apps"), entry("decision", "skill", "Discuss", true), entry("word", "script", "Games")];
test("New omits unlisted skills and scripts while plugins keep them and permission checks still apply", () => {
  const catalog: StartEntry[] = [
    { id: "test.skill", owner: "test", title: "Skill", description: "A task", action: "skill", skill: "example", category: "Examples", prompt: "Task", listed: false },
    { id: "test.internal", owner: "test", title: "Internal", description: "A row action", action: "script", agent: false, listed: false },
    { id: "test.script", owner: "test", title: "Script", description: "A setup", action: "script", agent: false, listed: true },
    { id: "test.default", owner: "test", title: "Default", description: "A setup", action: "script", agent: false },
  ];
  const registry = new PluginRegistry({ product: { id: "test", title: "Test" }, brand: { title: "Test" }, plugins: [{ id: "test" }], startEntries: catalog });
  const visible = connectionEntriesOf(registry, unrestrictedAccess);
  assert.deepEqual(visible.map((entry) => entry.id), ["test.script", "test.default"]);
  assert.equal(registry.startEntries.find((entry) => entry.id === "test.internal")?.listed, false);
  const restricted = createAccessContext({ enabled: true, user: { id: "alice", label: "Alice", rights: ["runs.write"], startEntries: ["test.internal", "test.default"] } });
  assert.deepEqual(connectionEntriesOf(registry, restricted).map((entry) => entry.id), ["test.default"]);
  const html = renderToStaticMarkup(createElement(StartMenu, { entries: visible, defaultEntry: "test.internal", onNewChat: () => {}, onStart: () => {} }));
  assert.match(html, /aria-label="New chat"/);
  assert.doesNotMatch(html, /Internal/);
});

test("the compact start keeps permissions, a guided default and the pending state", () => {
  const menu = (props: Partial<Parameters<typeof StartMenu>[0]>) => renderToStaticMarkup(createElement(StartMenu, {
    entries, onNewChat: () => {}, onStart: () => {}, ...props,
  }));
  assert.equal(menu({ entries: [], onNewChat: undefined }), "");
  assert.doesNotMatch(menu({ entries: [] }), /Templates/);
  assert.doesNotMatch(menu({ onNewChat: undefined }), /New chat/);
  assert.match(menu({ onNewChat: undefined }), /aria-label="Templates"/);
  const guided = menu({ defaultEntry: "decision" });
  assert.match(guided, /aria-label="Set up decision"/);
  assert.match(guided, /aria-description="Description decision"/);
  assert.doesNotMatch(guided, /New chat/);
  const pending = menu({ starting: { entryId: "word" } });
  assert.match(pending, /aria-busy="true".*Starting \.\.\./s);
  assert.equal((pending.match(/<button[^>]* disabled=""/g) ?? []).length, 2);
});
