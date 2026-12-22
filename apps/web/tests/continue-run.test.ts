import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WORKSPACE_METADATA_ID } from "../../../plugins/ragents.workspace/contract.ts";
import { webPlugin } from "../../../plugins/ragents.workspace/web/index.tsx";
import { inputBarFor, PluginRegistry, type SessionContext, type SessionNavigation } from "../src/PluginRegistry.tsx";

const registry = new PluginRegistry({ brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [], plugins: [webPlugin] });
const navigation: SessionNavigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined, openRun: () => {} };
const at = "2026-12-20T10:00:00Z";
const runView = { id: "run", revision: 1, title: "Run", ownerId: "owner", primaryActorId: "coordinator", createdAt: at, forkedFrom: null,
  actors: [], inputs: [], turns: [], subscriptions: [], actions: [], artifacts: [], pluginStates: [] };
const metadata = (continuable: boolean) => ({ [WORKSPACE_METADATA_ID]: { binding: { machine: "server", folder: "fresh" }, summary: "New folder", folders: [], continuable } });
const session = {
  session: { id: "run", title: "Run", updatedAt: 0, metadata: metadata(true) }, runView, connected: true, running: false,
  workstation: { id: "vscode-1", label: "Notebook", folders: ["/home/user/project"] },
} as unknown as SessionContext;

const entriesOf = (changes: Partial<SessionContext> = {}, actorId = "coordinator", shown = navigation) =>
  inputBarFor(registry.inputBarEntries, { actorId, navigation: shown, session: { ...session, ...changes } });

test("a server run of the owner is offered in the folder of the window, named with folder and workstation", () => {
  const [entry, ...others] = entriesOf();
  assert.deepEqual(others, []);
  assert.deepEqual([entry.label, entry.summary, entry.attention], ["Continue in this folder", "project on Notebook", undefined]);
  const content = renderToStaticMarkup(entry.content as ReactElement);
  assert.match(content, /\/home\/user\/project/);
  assert.match(content, /This run stays unchanged on the server\./);
  const several = entriesOf({ workstation: { id: "vscode-1", label: "Notebook", folders: ["/home/user/project", "C:\\work\\shop"] } });
  assert.equal(several[0].summary, "2 folders on Notebook");
});

test("the entry is missing in the browser, for a run that cannot continue, for other actors, and where no other run can be shown", () => {
  assert.deepEqual(entriesOf({ workstation: undefined }), []);
  assert.deepEqual(entriesOf({ session: { ...session.session, metadata: metadata(false) } }), []);
  assert.deepEqual(entriesOf({ session: { ...session.session, metadata: undefined } }), []);
  assert.deepEqual(entriesOf({ runView: undefined }), []);
  assert.deepEqual(entriesOf({}, "helper"), []);
  assert.deepEqual(entriesOf({}, "coordinator", { ...navigation, openRun: undefined }), []);
});

test("a working or disconnected run names why the copy has to wait", () => {
  const contentOf = (changes: Partial<SessionContext>) => renderToStaticMarkup(entriesOf(changes)[0].content as ReactElement);
  assert.match(contentOf({ running: true }), /disabled.*The run is working\. Wait until it is idle or stop it\./s);
  assert.match(contentOf({ connected: false }), /disabled.*Reconnect to continue this run\./s);
});
