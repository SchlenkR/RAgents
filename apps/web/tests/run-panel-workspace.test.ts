import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge } from "@ragents/ui/ui/badge.tsx";
import type { SessionContext, SessionNavigation, WorkspaceTabContribution } from "../src/PluginRegistry.tsx";
import { RunPanelHostProvider, createBrowserHost } from "../src/run-panel/host.ts";
import { RunPanelMenu } from "../src/run-panel/RunPanelMenu.tsx";
import { RunPanelWorkspace } from "../src/run-panel/RunPanelWorkspace.tsx";
import {
  activeWorkspaceTab,
  DEFAULT_RUN_PANEL_WORKSPACE_STATE,
  parseRunPanelWorkspaceState,
  runPanelWorkspaceStorageKey,
  saveRunPanelWorkspaceState,
} from "../src/run-panel/workspace-state.ts";

const inVsCode = (child: ReactNode) => createElement(RunPanelHostProvider, { value: { ...createBrowserHost({} as Window), kind: "vscode" } }, child);
const Icon = ({ text }: { text: string }) => createElement("svg", { "data-icon": text });
const tab = (id: string, label: string, order: number, extra: Partial<WorkspaceTabContribution> = {}): WorkspaceTabContribution => ({
  id, label, order, Icon: () => createElement(Icon, { text: id }), Panel: () => createElement("p", null, `Panel ${label}`), ...extra,
});
const tabs = [
  tab("files", "Files", 260),
  tab("documents", "Documents", 200, { Badge: () => createElement(Badge, { variant: "secondary" }, "3"), keepMounted: true }),
  tab("executions", "Executions", 110),
];
const session = { session: { id: "run-a", title: "Run", updatedAt: 0 }, messages: [] } as unknown as SessionContext;
const navigationFor = (activeTabId: string): SessionNavigation => ({ activeTabId, openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined });
const attribute = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((match) => match[1]);

function fakeWindow(context: { after: (fn: () => void) => void }) {
  const values = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } },
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return values;
}

test("the sidebar state is parsed strictly", () => {
  assert.deepEqual(parseRunPanelWorkspaceState(null), DEFAULT_RUN_PANEL_WORKSPACE_STATE);
  assert.deepEqual(parseRunPanelWorkspaceState(JSON.stringify({ tab: "files" })), { tab: "files" });
  assert.deepEqual(parseRunPanelWorkspaceState(JSON.stringify({ tab: null })), { tab: null });
  assert.throws(() => parseRunPanelWorkspaceState(JSON.stringify({})), /invalid/);
  assert.throws(() => parseRunPanelWorkspaceState(JSON.stringify({ tab: 3 })), /invalid/);
  assert.throws(() => parseRunPanelWorkspaceState(JSON.stringify({ tab: "files", height: 300 })), /invalid/);
});

test("the open tab applies only while the surface is open and the tab is available", () => {
  assert.equal(activeWorkspaceTab({ tab: null }, tabs), "");
  assert.equal(activeWorkspaceTab({ tab: "documents" }, tabs), "documents");
  assert.equal(activeWorkspaceTab({ tab: "removed" }, tabs), "");
});

test("opening, selecting again and closing write the tab per run to browser storage", (context) => {
  const values = fakeWindow(context);
  const key = runPanelWorkspaceStorageKey("run-a");
  const stored = () => parseRunPanelWorkspaceState(values.get(key) ?? null);
  const click = (tabId: string) => {
    const state = stored();
    saveRunPanelWorkspaceState("run-a", { ...state, tab: activeWorkspaceTab(state, tabs) === tabId ? null : tabId });
  };
  click("files");
  assert.deepEqual(stored(), { tab: "files" });
  click("documents");
  assert.equal(activeWorkspaceTab(stored(), tabs), "documents");
  click("documents");
  assert.deepEqual(stored(), { tab: null });
  assert.equal(values.has(runPanelWorkspaceStorageKey("run-b")), false);
});

test("the views menu is one button that carries the badges of its entries as dots", () => {
  const view = (id: string, badge?: string) => ({ id, title: id, icon: createElement(Icon, { text: id }), open: false, ...(badge ? { badge: createElement(Badge, null, badge) } : {}) });
  const html = renderToStaticMarkup(createElement(RunPanelMenu, { onPick: () => {}, views: [view("files"), view("documents", "3 new")] }));
  assert.deepEqual(attribute(html, "aria-label"), ["Views"]);
  assert.deepEqual(attribute(html, "title"), []);
  assert.deepEqual(attribute(html, "aria-haspopup"), ["menu"]);
  assert.match(html, /data-slot="badge"[^>]*><span class="sr-only">3 new<\/span>/);
  assert.equal((html.match(/data-slot="badge"/g) ?? []).length, 1);
  assert.equal(renderToStaticMarkup(createElement(RunPanelMenu, { container: null, onPick: () => {}, views: [view("files")] })), "", "the menu waits for its place in the header");
});

test("the sidebar shows the open tab as a pop-out with name, close button and backdrop and stays hidden when closed", () => {
  const open = renderToStaticMarkup(createElement(RunPanelWorkspace, { navigation: navigationFor("files"), onClose: () => {}, open: true, session, tabs }));
  assert.match(open, /<section[^>]*aria-label="Sidebar"[^>]*id="run-panel-workspace"/);
  assert.doesNotMatch(open, /<section[^>]*hidden=""/);
  assert.match(open, /<h2[^>]*>Files<\/h2>/);
  assert.match(open, /aria-label="Close sidebar"/);
  assert.match(open, /bg-backdrop/);
  assert.match(open, /Panel Files/);
  assert.doesNotMatch(open, /Panel Documents|Panel Executions/);
  const closed = renderToStaticMarkup(createElement(RunPanelWorkspace, { navigation: navigationFor(""), onClose: () => {}, open: false, session, tabs }));
  assert.match(closed, /<section[^>]*hidden=""/);
  assert.doesNotMatch(closed, /bg-backdrop/);
  assert.doesNotMatch(closed, /Panel Files|Panel Documents|Panel Executions/);
});

test("the run panel shows the sidebar only in the panel layout, a mini-app in an editor tab gets none", async (context) => {
  const values = fakeWindow(context);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const { PluginChat } = await import("../src/PluginChat.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const registry = new PluginRegistry({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [],
    plugins: [{ id: "test", workspaceTabs: tabs, surfaceElements: [{ id: "test.apps", order: 1, select: () => [{ id: "board", title: "Board" }], Element: () => createElement("p", null, "Board-App") }] }],
  });
  const run = { id: "run-a", title: "Run", updatedAt: 0 };
  const panel = renderToStaticMarkup(inVsCode(createElement(PluginChat, { layout: "panel", registry, session: run })));
  assert.match(panel, /aria-label="Views"/);
  assert.match(panel, /<section[^>]*aria-label="Sidebar"[^>]*hidden=""/);
  assert.equal(values.size, 0, "nothing is stored without a click");
  const element = renderToStaticMarkup(inVsCode(createElement(PluginChat, { layout: { element: "board" }, registry, session: run })));
  assert.match(element, /Board-App/);
  assert.doesNotMatch(element, /aria-label="(Views|Sidebar)"/);
});

test("tabs and header contributions that need the workspace are missing for a run whose workspace the viewer cannot reach", async (context) => {
  fakeWindow(context);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const { PluginChat } = await import("../src/PluginChat.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const { unrestrictedAccess } = await import("../../../packages/ragents/src/access.ts");
  const registry = new PluginRegistry({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [],
    plugins: [{
      id: "test",
      workspaceTabs: [tab("files", "Files", 260), tab("diagnostics", "Diagnostics", 300, { requiresWorkspace: true })],
      sessionHeaders: [
        { id: "test.processes", order: 1, requiresWorkspace: true, Header: () => null },
        { id: "test.activity", order: 2, Header: () => null },
      ],
    }],
  });
  const run = (workspaceAccessible?: boolean) => ({ id: "run-a", title: "Run", updatedAt: 0, ...(workspaceAccessible === undefined ? {} : { workspaceAccessible }) });
  const contextOf = (workspaceAccessible?: boolean) => ({ session: run(workspaceAccessible), messages: [] }) as unknown as SessionContext;
  const ids = (entries: readonly { id: string }[]) => entries.map((entry) => entry.id);

  assert.deepEqual(ids(registry.availableTabs(contextOf(false))), ["files"]);
  assert.deepEqual(ids(registry.registeredTabs(contextOf(false))), ["files", "diagnostics"], "the tab stays registered, a reference to it does not throw");
  assert.deepEqual(ids(registry.headersFor(contextOf(false), unrestrictedAccess)), ["test.activity"]);
  for (const reachable of [true, undefined]) {
    assert.deepEqual(ids(registry.availableTabs(contextOf(reachable))), ["files", "diagnostics"]);
    assert.deepEqual(ids(registry.headersFor(contextOf(reachable), unrestrictedAccess)), ["test.processes", "test.activity"]);
  }
});

test("browser-only tool contributions stay out of the VS Code menu", async (context) => {
  fakeWindow(context);
  const { PluginChat } = await import("../src/PluginChat.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const registry = new PluginRegistry({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [],
    plugins: [{ id: "test", workspaceTabs: [tab("journal", "Journal", 2, { hosts: ["browser"] })] }],
  });
  const content = createElement(PluginChat, { registry, session: { id: "run-a", title: "Run", updatedAt: 0 } });
  const browser = renderToStaticMarkup(createElement(RunPanelHostProvider, { value: createBrowserHost({} as Window) }, content));
  const vscode = renderToStaticMarkup(inVsCode(content));
  assert.match(browser, /aria-label="Views"/);
  assert.doesNotMatch(vscode, /aria-label="Views"/, "a run without views has no menu");
});

test("status contributions appear only in the browser, and the journal has a tab in both hosts", async (context) => {
  fakeWindow(context);
  const { PluginChat } = await import("../src/PluginChat.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const { webPlugin } = await import("../../../plugins/ragents.orchestration/web/index.tsx");
  const status = { id: "state", order: 1, Status: () => createElement("i", null, "status contribution") };
  const registry = new PluginRegistry({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [],
    plugins: [{ id: "test", sessionStatus: [status], workspaceTabs: [tab("files", "Files", 1)] }],
  });
  const content = createElement(PluginChat, { registry, session: { id: "run-a", title: "Run", updatedAt: 0 } });
  assert.doesNotMatch(renderToStaticMarkup(inVsCode(content)), /status contribution/);
  assert.equal(webPlugin.workspaceTabs?.find(({ label }) => label === "Journal")?.hosts, undefined);
});

test("the Files tab offers only the file storage without a reachable workspace", async () => {
  const { FileBrowserPanel } = await import("../../../plugins/ragents.workspace/web/FileBrowser.tsx");
  const render = (workspaceAccessible: boolean) => renderToStaticMarkup(createElement(FileBrowserPanel, {
    active: true, navigation: navigationFor("files"), selection: undefined,
    session: { session: { id: "run-a", title: "Run", updatedAt: 0, workspaceAccessible }, messages: [] } as unknown as SessionContext,
  }));
  const foreign = render(false);
  assert.match(foreign, /File storage/);
  assert.doesNotMatch(foreign, /Working directory/);
  assert.match(render(true), /Working directory[\s\S]*File storage/);
});

test("Files opens beside the chat by default and shows a viewer without inspection only the plugin folders with their right", async (context) => {
  fakeWindow(context);
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const { webPlugin, WORKSPACE_FILES_TAB_ID } = await import("../../../plugins/ragents.workspace/web/index.tsx");
  const { webPlugin: orchestration } = await import("../../../plugins/ragents.orchestration/web/index.tsx");
  const { fileRootsOf } = await import("../../../plugins/ragents.workspace/web/file-roots.ts");
  const { WORKSPACE_METADATA_ID } = await import("../../../plugins/ragents.workspace/contract.ts");
  const files = webPlugin.workspaceTabs!.find((entry) => entry.id === WORKSPACE_FILES_TAB_ID)!;
  assert.equal(files.placement, "window");
  assert.notEqual(files.openByDefault, false);
  assert.equal(orchestration.workspaceTabs!.find((entry) => entry.label === "Agents")!.openByDefault, false);

  const run = (folders: readonly unknown[]) => ({ id: "run-a", title: "Run", updatedAt: 0,
    metadata: { [WORKSPACE_METADATA_ID]: { binding: { machine: "server", folder: "fresh" }, summary: "New folder", folders } } });
  const shared = run([{ id: "example.source", label: "Source", readRight: "runs.read" }, { id: "example.internal", label: "Internal", readRight: "runs.inspect" }]);
  const withRights = (...rights: string[]) => ({ user: { id: "alice", label: "Alice" }, can: (right: string) => rights.includes(right) }) as never;
  const ids = (value: ReturnType<typeof run>, access: never) => fileRootsOf(value, access).map(({ id }) => id);
  assert.deepEqual(ids(shared, withRights("runs.read")), ["example.source"]);
  assert.deepEqual(ids(shared, withRights("runs.read", "runs.inspect")), ["workspace", "files", "example.source", "example.internal"]);

  const registry = new PluginRegistry({ brand: { title: "Example" }, product: { id: "example", title: "Example" }, startEntries: [], plugins: [webPlugin] });
  const shown = (value: ReturnType<typeof run>) => registry.availableTabs({ session: value, messages: [] } as unknown as SessionContext, withRights("runs.read"))
    .some((entry) => entry.id === WORKSPACE_FILES_TAB_ID);
  assert.equal(shown(shared), true);
  assert.equal(shown(run([])), false);
});

test("a tab placed as a window joins the browser's header windows instead of the menu and stays in the VS Code menu", async (context) => {
  fakeWindow(context);
  const { PluginChat } = await import("../src/PluginChat.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const profile = (plugin: { workspaceTabs: WorkspaceTabContribution[]; workspaceTabsFor?: () => WorkspaceTabContribution[] }) => ({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [], plugins: [{ id: "test", ...plugin }],
  });
  const registry = new PluginRegistry(profile({
    workspaceTabs: [tab("files", "Files", 1), tab("preview", "Preview", 2, { placement: "window", Badge: () => createElement(Badge, null, "2 checks") })],
    workspaceTabsFor: () => [tab("report", "Report", 3, { placement: "window" })],
  }));
  assert.deepEqual(registry.availableTabs(session).map((entry) => [entry.id, entry.placement ?? "sidebar"]), [["files", "sidebar"], ["preview", "window"], ["report", "window"]]);
  assert.throws(() => new PluginRegistry(profile({ workspaceTabs: [tab("files", "Files", 1), tab("files", "Files", 2, { placement: "window" })] })), /registered twice: files/);
  const content = createElement(PluginChat, { registry, session: { id: "run-a", title: "Run", updatedAt: 0 } });
  const menu = (html: string) => html.slice(html.indexOf("data-run-menu"));
  const browser = renderToStaticMarkup(createElement(RunPanelHostProvider, { value: createBrowserHost({} as Window) }, content));
  assert.notEqual(browser.indexOf("data-run-menu"), -1);
  assert.deepEqual(attribute(browser, "data-dock-window"), ["chat", "tab:preview", "tab:report"], "the window tabs follow Chat among the header windows");
  assert.match(browser.match(/data-dock-window="tab:preview"[\s\S]*?<\/button>/)?.[0] ?? "", /<span class="sr-only">2 checks<\/span>/, "the header button carries the badge as a dot");
  assert.match(menu(renderToStaticMarkup(inVsCode(content))), /<span class="sr-only">2 checks<\/span>/, "VS Code keeps every tab in its menu");
});

test("orchestration registers Agents as a persistent window in the browser and a run tool in VS Code", async (context) => {
  fakeWindow(context);
  const { webPlugin } = await import("../../../plugins/ragents.orchestration/web/index.tsx");
  const { AGENTS_TAB_ID, AgentsPanel } = await import("../../../plugins/ragents.orchestration/web/run-panel/AgentsPanel.tsx");
  const { PluginRegistry } = await import("../src/PluginRegistry.tsx");
  const { workspaceTabPanelId } = await import("../src/run-panel/dock-state.ts");
  const registry = new PluginRegistry({ brand: { title: "Example" }, product: { id: "example", title: "Example" }, startEntries: [], plugins: [webPlugin] });
  const agents = registry.registeredTabs(session).find((tab) => tab.id === AGENTS_TAB_ID)!;
  assert.equal(agents.Panel, AgentsPanel);
  assert.equal(agents.placement, "window");
  assert.equal(agents.keepMounted, true);
  assert.equal(agents.readRight, undefined);
  assert.equal(workspaceTabPanelId(agents), `tab:${AGENTS_TAB_ID}`);
  assert.equal(registry.availableTabs(session).some((tab) => tab.id === AGENTS_TAB_ID), false);
  const loaded = { ...session, runView: { id: "run-a", ownerId: "owner", primaryActorId: null, actors: [], turns: [], inputs: [], subscriptions: [], pluginStates: [], actions: [], artifacts: [] } };
  assert.equal(registry.availableTabs(loaded).filter((tab) => tab.id === AGENTS_TAB_ID).length, 1);
  assert.equal(registry.sessionHeaders.some((header) => header.id === AGENTS_TAB_ID), false);
  const popout = renderToStaticMarkup(inVsCode(createElement(RunPanelWorkspace, { navigation: navigationFor(AGENTS_TAB_ID), onClose: () => {}, open: true, session: loaded, tabs: [agents] })));
  assert.match(popout, /<h2[^>]*>Agents<\/h2>/);
  assert.doesNotMatch(popout, /data-slot="popover|data-docking=/);
});
