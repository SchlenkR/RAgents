import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { before, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DomainError } from "@ragents/engine";
import type { RunSharing } from "../../../packages/ragents/src/domain/model";
import type { HostStartProgress } from "../../../packages/ragents/src/runtime/host-progress";
import type { RunSharingResult } from "../../server/src/api/contracts";
import { HOST_API_VERSION } from "../../server/src/host-api";
import { HOST_API_RECORD_FILE } from "../../server/src/host-version";
import { registerHost } from "../../server/src/host-registry";
import { session, SESSION_TOKEN, startStubServer, stubProfile, waitFor } from "./fixtures";
import { hostEnvironmentSecretKey, workstationSecretKey } from "../src/settings";
import { ragentsDataRoot } from "../../server/src/data-directory";
import { findExecutable } from "../src/host-process";
import { machineTarget, recordingNode, serveReleases, writeRelease, type ReleaseFile } from "./release-fixture";
import { workspaceClientContracts } from "../../../plugins/ragents.workspace/contract.ts";

const extensionRoot = fileURLToPath(new URL("..", import.meta.url));
const execute = promisify(execFile);

const copyExtension = (directory: string): void => {
  copyFileSync(path.join(extensionRoot, "dist/extension.js"), path.join(directory, "extension.js"));
  cpSync(path.join(extensionRoot, "dist/vendor"), path.join(directory, "vendor"), { recursive: true });
};

before(() => {
  const built = spawnSync(process.execPath, ["esbuild.mjs"], { cwd: extensionRoot, encoding: "utf8" });
  assert.equal(built.status, 0, `${built.stdout}${built.stderr}`);
});

/** The .vsix brings no node_modules; the stub is everything the bundle finds when loading and activating. */
const VSCODE_STUB = `const noop = () => undefined;
const settings = { "ragents.connections": [], "ragents.theme": "auto", "ragents.zoom": 100, "ragents.palette": "schichtwerk", "ragents.codeStyle": "tint", "ragents.corners": "round", "ragents.density": "comfortable", "ragents.timestampAlign": "right", "ragents.timestampGap": "4", "ragents.timestampIndent": "0" };
const configurationWrites = [];
const providers = new Map();
const commandHandlers = new Map();
const contextValues = new Map();
const quickPicks = { calls: [], answers: [] };
const notifications = [];
const configurationListeners = new Set();
const disposable = { dispose: noop };
const event = () => disposable;
const uri = (value) => ({ scheme: "file", path: value, fsPath: value, toString: () => value });

class EventEmitter {
  constructor() {
    this.listeners = new Set();
    this.event = (listener) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
  }
  fire(value) { for (const listener of this.listeners) listener(value); }
  dispose() { this.listeners.clear(); }
}

module.exports = {
  EventEmitter,
  providers,
  contextValues,
  quickPicks,
  notifications,
  configurationWrites,
  ThemeIcon: class { constructor(id) { this.id = id; } },
  ThemeColor: class { constructor(id) { this.id = id; } },
  Disposable: class { constructor(dispose) { this.dispose = dispose ?? noop; } },
  Uri: { file: uri, parse: uri, joinPath: (base, ...parts) => uri([base.fsPath, ...parts].join("/")) },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  ViewColumn: { Active: -1 },
  commands: {
    registerCommand: (name, handler) => { commandHandlers.set(name, handler); return { dispose: () => commandHandlers.delete(name) }; },
    executeCommand: (name, ...args) => {
      if (name === "setContext") contextValues.set(args[0], args[1]);
      return Promise.resolve(commandHandlers.get(name)?.(...args));
    },
  },
  env: { openExternal: () => Promise.resolve(true) },
  extensions: { getExtension: () => undefined },
  window: {
    activeColorTheme: { kind: 2 },
    createOutputChannel: () => ({ appendLine: noop, append: noop, show: noop, dispose: noop }),
    createStatusBarItem: () => ({ text: "", tooltip: "", command: "", show: noop, hide: noop, dispose: noop }),
    createWebviewPanel: () => { throw new Error("No webview panel is expected on activation"); },
    registerWebviewViewProvider: (id, provider) => { providers.set(id, provider); return { dispose: () => providers.delete(id) }; },
    registerUriHandler: () => disposable,
    onDidChangeActiveColorTheme: event,
    showErrorMessage: (message) => { notifications.push(message); return Promise.resolve(undefined); },
    showInformationMessage: (message) => { notifications.push(message); return Promise.resolve(undefined); },
    showWarningMessage: () => Promise.resolve(undefined),
    showQuickPick: (items, options) => {
      quickPicks.calls.push({ items, options });
      const answer = quickPicks.answers.shift();
      return Promise.resolve(typeof answer === "function" ? answer(items) : answer);
    },
    showOpenDialog: () => Promise.resolve(undefined),
    showTextDocument: () => Promise.resolve(undefined),
    withProgress: (_options, task) => task({ report: noop }, { isCancellationRequested: false, onCancellationRequested: event }),
  },
  workspace: {
    name: undefined,
    workspaceFolders: undefined,
    settings,
    getConfiguration: (section) => ({
      get: (key) => settings[section + "." + key],
      inspect: (key) => ({ globalValue: settings[section + "." + key] }),
      update: (key, value, target) => {
        configurationWrites.push({ key: section + "." + key, value, target });
        settings[section + "." + key] = value;
        const changed = { affectsConfiguration: (id) => id === section || id === section + "." + key };
        for (const listener of configurationListeners) listener(changed);
        return Promise.resolve(undefined);
      },
    }),
    registerTextDocumentContentProvider: () => disposable,
    onDidChangeConfiguration: (listener) => { configurationListeners.add(listener); return { dispose: () => configurationListeners.delete(listener) }; },
    onDidChangeWorkspaceFolders: event,
    openTextDocument: () => Promise.resolve(undefined),
  },
};
`;

const LOAD_EXTENSION = `const Module = require("node:module");
const stub = require.resolve("./vscode.cjs");
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === "vscode" ? stub : resolveFilename.call(this, request, ...rest);
};
const vscode = require("./vscode.cjs");
const extension = require("./extension.js");
const workspaceState = new Map();
const secrets = new Map();
const context = {
  subscriptions: [],
  extensionPath: process.cwd(),
  extensionUri: vscode.Uri.file(process.cwd()),
  globalStorageUri: vscode.Uri.file(process.cwd() + "/storage/User/globalStorage/ragents"),
  extension: { id: "purestate.ragents-vscode" },
  globalState: { get: () => undefined, update: () => Promise.resolve(undefined) },
  workspaceState: { get: (key) => workspaceState.get(key), update: (key, value) => { workspaceState.set(key, value); return Promise.resolve(undefined); } },
  secrets: { keys: async () => [...secrets.keys()], get: (key) => Promise.resolve(secrets.get(key)), store: (key, value) => { secrets.set(key, value); return Promise.resolve(undefined); }, delete: (key) => { secrets.delete(key); return Promise.resolve(undefined); }, onDidChange: () => ({ dispose: () => undefined }) },
};
const assert = require("node:assert/strict");
const path = require("node:path");
const settings = vscode.workspace.settings;
const host = path.join(process.cwd(), "host");
const names = (api) => api.snapshots().map((snapshot) => snapshot.connection.name);
const waitFor = async (condition) => {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > 15_000) throw new Error("Condition was not met.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
`;

const ACTIVATE = `${LOAD_EXTENSION}

/** The panel page sends exactly these actions; they write ragents.connections and report errors in the page. */
const checkPanelActions = async (api) => {
  assert.equal(api.panel().page, "connections", "without an environment the local shell shows connection management");
  assert.equal(api.activeEnvironment(), undefined);
  for (const page of ["runs", "connections", "start"]) {
    await api.panelAction({ action: "page", page });
    assert.equal(api.panel().page, "connections");
  }

  await api.panelAction({ action: "addServer", name: "first", url: "http://127.0.0.1:59991" });
  await api.panelAction({ action: "addServer", name: "second", url: "http://127.0.0.1:59992" });
  await api.panelAction({ action: "page", page: "connections" });
  assert.deepEqual(settings["ragents.connections"], [
    { name: "first", url: "http://127.0.0.1:59991" },
    { name: "second", url: "http://127.0.0.1:59992" },
  ]);

  // Sharing goes to the run's server: a refusal stays in the dialog, closing removes it, without a dialog the caller gets it.
  await api.panelAction({ action: "openSharing", name: "first", runId: "run-a" });
  assert.equal(api.panel().sharing.runId, "run-a");
  assert.equal(api.panel().sharing.result, undefined);
  assert.equal(typeof api.panel().sharing.error, "string", "the unreachable server's refusal appears in the dialog");
  await api.panelAction({ action: "closeSharing" });
  assert.equal(api.panel().sharing, undefined);
  await assert.rejects(api.panelAction({ action: "share", name: "first", runId: "run-a", sharing: { everyone: null, users: [] } }));

  await api.panelAction({ action: "addServer", name: "no-scheme", url: "localhost:59993" });
  assert.equal(settings["ragents.connections"].length, 2, "an address without a scheme does not get through");
  assert.notEqual(api.panel().problem, undefined, "the reason appears in the page");

  // Editing replaces the entry in place instead of removing it and appending it again.
  await api.panelAction({ action: "updateServer", name: "first", newName: "first-new", url: "http://127.0.0.1:59994" });
  assert.deepEqual(settings["ragents.connections"], [
    { name: "first-new", url: "http://127.0.0.1:59994" },
    { name: "second", url: "http://127.0.0.1:59992" },
  ]);
  assert.equal(api.panel().problem, undefined);
  assert.deepEqual(names(api), ["first-new", "second"]);

  await api.panelAction({ action: "updateServer", name: "first-new", newName: "second", url: "http://127.0.0.1:59994" });
  assert.notEqual(api.panel().problem, undefined, "a duplicate name does not get through");
  assert.deepEqual(names(api), ["first-new", "second"]);

  await api.panelAction({ action: "addProfile", name: "core", profileFile: path.join(host, "ragents.config.core.ts") });
  assert.deepEqual(names(api), ["first-new", "second", "core"]);
  await api.panelAction({ action: "updateProfile", name: "core", newName: "development", profileFile: path.join(host, "ragents.config.developer.ts") });
  assert.deepEqual(settings["ragents.connections"][2], { name: "development", profileFile: path.join(host, "ragents.config.developer.ts") });
  await api.panelAction({ action: "updateProfile", name: "development", newName: "development", profileFile: path.join(host, "ragents.config.missing.ts") });
  assert.notEqual(api.panel().problem, undefined, "a profile file that does not exist does not get through");

  await api.panelAction({ action: "stopProfile", name: "development" });
  assert.equal(api.panel().connections[2].state.kind, "stopped");

  await api.panelAction({ action: "remove", name: "second" });
  assert.deepEqual(names(api), ["first-new", "development"]);

  // The suggestions of the dialog come from the host folder; without a host the list stays empty.
  assert.deepEqual(api.panel().profileSuggestions, []);
  context.globalState.get = () => host;
  assert.deepEqual(api.panel().profileSuggestions, [
    path.join(host, "ragents.config.core.ts"),
    path.join(host, "ragents.config.developer.ts"),
  ]);
  context.globalState.get = () => undefined;

  const development = api.panel().connections[1];
  assert.equal(development.kind, "profile");
  assert.equal(development.address, path.join(host, "ragents.config.developer.ts"));
};

/** Start shows a clicked template as starting until the next state; a start that opens no run must still send one. */
const checkNewRunAnswers = async (api) => {
  const posted = [];
  const ignore = () => ({ dispose: () => undefined });
  vscode.providers.get("ragents.runPanel").resolveWebviewView({
    webview: { options: {}, html: "", cspSource: "vscode-webview:", asWebviewUri: (uri) => uri, onDidReceiveMessage: ignore,
      postMessage: (message) => { posted.push(message); return Promise.resolve(true); } },
    onDidDispose: ignore,
    show: () => undefined,
  });
  await assert.rejects(api.panelAction({ action: "newRun", name: "missing", entryId: "demo.circle" }), /not in ragents.connections/);
  assert.ok(posted.some((message) => message.type === "ragents.panel.state"), "a failed start answers with the next state");
};

process.on("unhandledRejection", (cause) => { console.error("unhandledRejection:", cause); process.exit(4); });
extension.activate(context).then(
  async (api) => {
    if (typeof api.connections !== "function") throw new Error("activate returns no API");
    await checkPanelActions(api);
    await checkNewRunAnswers(api);
    await extension.deactivate();
    process.exit(0);
  },
  (cause) => { console.error("activate:", cause && cause.stack ? cause.stack : cause); process.exit(5); },
).catch((cause) => { console.error("panelAction:", cause && cause.stack ? cause.stack : cause); process.exit(6); });
`;

const CHECK_SHARING = `${LOAD_EXTENSION}
const configuration = JSON.parse(process.env.RAGENTS_TEST_SHARING);
settings["ragents.connections"] = [{ name: "first", url: configuration.url }];
secrets.set("ragents.token:" + configuration.url, configuration.token);
const posted = [];
const ignore = () => ({ dispose() {} });
const check = async () => {
  const api = await extension.activate(context);
  await waitFor(() => api.session("first")?.status.kind === "connected");
  await api.panelAction({ action: "page", page: "connections" });
  vscode.providers.get("ragents.runPanel").resolveWebviewView({
    webview: { options: {}, html: "", cspSource: "vscode-webview:", asWebviewUri: (uri) => uri,
      onDidReceiveMessage: ignore,
      postMessage: (message) => { posted.push(message); return Promise.resolve(true); } },
    onDidDispose: ignore,
    show() {},
  });
  const panelState = () => posted.findLast((message) => message.type === "ragents.panel.state").state;
  const action = (sharing) => ({ action: "share", name: "first", runId: "run-a", sharing });
  await api.panelAction({ action: "openSharing", name: "first", runId: "run-a" });
  assert.deepEqual(api.panel().sharing.result, configuration.initial);
  assert.deepEqual(panelState().sharing.result, configuration.initial);

  const saved = api.panelAction(action(configuration.next));
  assert.equal(api.panel().sharing.pending, true);
  assert.equal(panelState().sharing.pending, true, "the webview disables changes until the answer");
  assert.deepEqual(panelState().sharing.result, configuration.initial);
  const overlapping = api.panelAction(action({ everyone: "write", users: [] }));
  assert.equal(api.panel().sharing.pending, true, "a second pending change leaves the first request active");
  await Promise.all([saved, overlapping]);
  assert.deepEqual(api.panel().sharing.result, configuration.saved);
  assert.deepEqual(panelState().sharing.result, configuration.saved, "the returned labels and sharing replace the loaded state");
  assert.equal(api.panel().sharing.pending, undefined);
  assert.equal(api.panel().sharing.error, undefined);

  const refused = api.panelAction(action(configuration.refused));
  assert.equal(api.panel().sharing.pending, true);
  await refused;
  assert.deepEqual(api.panel().sharing.result, configuration.saved, "a refused edit restores the last server state");
  assert.equal(api.panel().sharing.error, "Sharing denied for this run");
  assert.equal(panelState().sharing.error, "Sharing denied for this run");
  assert.equal(panelState().sharing.pending, undefined);
  assert.deepEqual(panelState().sharing.result, configuration.saved);
  assert.deepEqual(vscode.notifications, [], "the save refusal belongs in the open dropdown");

  await api.panelAction({ action: "closeSharing" });
  assert.equal(api.panel().sharing, undefined);
  assert.equal(panelState().sharing, undefined);
  await api.panelAction({ action: "openSharing", name: "first", runId: "run-a" });
  assert.deepEqual(api.panel().sharing.result, configuration.saved, "closing kept the successfully saved sharing");
  assert.equal(api.panel().sharing.error, undefined);

  const late = api.panelAction(action(configuration.late));
  assert.equal(api.panel().sharing.pending, true);
  await api.panelAction({ action: "closeSharing" });
  await late;
  assert.equal(api.panel().sharing, undefined, "a late save answer never reopens the dropdown");
  assert.equal(panelState().sharing, undefined);
  await api.panelAction({ action: "openSharing", name: "first", runId: "run-a" });
  assert.deepEqual(api.panel().sharing.result, configuration.final, "closing while saving does not undo the server change");
  await api.panelAction({ action: "closeSharing" });
  await extension.deactivate();
};
process.on("unhandledRejection", (cause) => { console.error(cause); process.exit(4); });
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(6); });
`;

const CHECK_ENVIRONMENTS = `${LOAD_EXTENSION}
const configuration = JSON.parse(process.env.RAGENTS_TEST_ENVIRONMENTS);
settings["ragents.connections"] = configuration.connections;
settings["ragents.density"] = "compact";
secrets.set("ragents.token:" + configuration.connections[1].url, configuration.token);
const folder = path.join(process.cwd(), "workspace");
const otherFolder = path.join(process.cwd(), "other-workspace");
vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(folder) }];
workspaceState.set("ragents.activeEnvironment", "removed-environment");
const posted = [];
let receive;
let html = "";
let localState;
const ignore = () => ({ dispose() {} });
const view = {
  webview: { options: {}, cspSource: "vscode-webview:", asWebviewUri: (uri) => uri,
    get html() { return html; },
    set html(value) {
      html = value;
      const embedded = value.match(/id="state">([^<]+)<\\/script>/);
      localState = embedded ? JSON.parse(embedded[1]) : undefined;
    },
    onDidReceiveMessage: (listener) => { receive = listener; return ignore(); },
    postMessage: (message) => {
      if (message.type !== "workstation") posted.push(message);
      if (message.type === "ragents.panel.state") localState = message.state;
      return Promise.resolve(true);
    } },
  onDidDispose: ignore,
  show() {},
};
const appPanels = [];
vscode.window.createWebviewPanel = (type, title, column, options) => {
  const listeners = new Set();
  const disposals = new Set();
  const app = {
    type, title, column, options,
    webview: { html: "",
      onDidReceiveMessage: (listener) => { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
      postMessage: (message) => { app.posted.push(message); return Promise.resolve(true); } },
    posted: [],
    onDidDispose: (listener) => { disposals.add(listener); return { dispose: () => disposals.delete(listener) }; },
    receive: (message) => { for (const listener of listeners) listener(message); },
    reveal() {},
    dispose() { for (const listener of disposals) listener(); },
  };
  appPanels.push(app);
  return app;
};
const resolveView = () => vscode.providers.get("ragents.runPanel").resolveWebviewView(view);
const framedUrl = () => {
  const source = view.webview.html.match(/<iframe[^>]+src="([^"]+)"/);
  assert.ok(source, "the selected environment supplies a frame even before a run is selected");
  return new URL(source[1].replaceAll("&amp;", "&"));
};
const assertEnvironment = (api, name) => {
  assert.equal(api.activeEnvironment(), name);
  const url = framedUrl();
  assert.equal(url.origin, configuration.connections.find((entry) => entry.name === name).url);
  assert.equal(url.searchParams.get("connection"), name);
  assert.equal(view.title, "RAgents: " + name);
  return url;
};
const managementState = () => localState;
const stop = async () => {
  await extension.deactivate();
  for (const subscription of context.subscriptions.splice(0)) subscription.dispose();
};
const ready = () => { posted.length = 0; receive({ type: "ready" }); return posted; };

const check = async () => {
  let api = await extension.activate(context);
  await waitFor(() => ["first", "second"].every((name) => api.session(name)?.status.kind === "connected"
    && api.session(name)?.workspaceClient?.status.kind === "registered"));
  resolveView();
  assert.equal(api.panel().page, "connections", "the bundled local page is only connection management");
  assert.equal(api.panel().looks.density, "compact");
  assert.equal(assertEnvironment(api, "first").searchParams.has("run"), false);
  assert.equal(framedUrl().searchParams.get("density"), "compact");
  assert.deepEqual(ready(), [{ type: "showPage", page: "start" }]);
  assert.equal(vscode.contextValues.get("ragents.canCreate"), true);
  await vscode.commands.executeCommand("ragents.showStart");
  assert.equal(view.badge.value, 2, "waiting inputs are scoped to the active environment");

  api.selectRun("first", "run-a");
  posted.length = 0;
  const frame = view.webview.html;
  assert.match(frame, /panel\\.js/, "the local page draws the history over the server's interface");
  const toggle = () => vscode.commands.executeCommand("ragents.switchRun");
  await toggle();
  const history = posted.at(-1).dropdown;
  assert.equal(posted.at(-1).type, "ragents.dropdown");
  assert.equal(history.kind, "runs");
  assert.deepEqual(history.state.connections.map((entry) => entry.name), ["first", "second"], "every configured server is a tab");
  assert.ok(history.state.connections.every((entry) => entry.runs.length > 0));
  assert.deepEqual(history.current, { connection: "first", runId: "run-a" });
  assert.ok(posted.every(({ type }) => type === "ragents.dropdown"), "opening history leaves the run in place");
  receive({ type: "ragents.panel", action: "dropdownReady" });
  assert.deepEqual(posted.at(-1), { type: "ragents.dropdown", dropdown: history }, "a page loaded later gets the open history");
  await toggle();
  assert.deepEqual(posted.at(-1), { type: "ragents.dropdown" }, "the same button closes it");
  assert.equal(framedUrl().searchParams.get("runsMenu"), "host");
  receive({ type: "openRuns", anchor: { x: 0.1, y: 0.05 } });
  assert.deepEqual(posted.at(-1).dropdown.anchor, { x: 0.1, y: 0.05 }, "the Runs button of the server's interface opens the same history below itself");
  assert.deepEqual(posted.at(-1).dropdown.state.connections.map((entry) => entry.name), ["first", "second"]);
  receive({ type: "openRuns", anchor: { x: 0.1, y: 0.05 } });
  assert.deepEqual(posted.at(-1), { type: "ragents.dropdown" });
  await toggle();
  posted.length = 0;
  receive({ type: "ragents.panel", action: "openRun", name: "first", runId: "run-b" });
  assert.deepEqual(posted, [{ type: "ragents.dropdown" }, { type: "selectRun", runId: "run-b" }]);
  assert.equal(view.webview.html, frame);
  posted.length = 0;
  receive({ type: "ragents.panel", action: "dropdownReady" });
  assert.deepEqual(posted, [], "a closed history stays closed");
  await toggle();
  receive({ type: "ragents.panel", action: "openRun", name: "second", runId: "run-a" });
  assert.equal(assertEnvironment(api, "second").searchParams.get("run"), "run-a", "a run of another tab switches the server");
  receive({ type: "ragents.panel", action: "showRuns", name: "first" });
  assert.equal(assertEnvironment(api, "first").searchParams.has("run"), false);
  assert.deepEqual(ready(), [{ type: "showPage", page: "runs" }]);
  await vscode.commands.executeCommand("ragents.showStart");

  const observed = [];
  context.subscriptions.push(api.messages((event) => observed.push(event)));
  for (const name of ["first", "second"]) {
    await vscode.commands.executeCommand("ragents.openAppInCenter", name, "run-a", "board--main", "Collection board");
  }
  for (const app of appPanels) {
    const source = app.webview.html.match(/<iframe[^>]+src="([^"]+)"/);
    const url = new URL(source[1].replaceAll("&amp;", "&"));
    assert.equal(url.searchParams.get("density"), "compact", "new app frames inherit the editor setting");
  }
  const panelHtmlBeforeSpacing = view.webview.html;
  const appHtmlBeforeSpacing = appPanels.map((app) => app.webview.html);
  const applyDensity = async (density, action) => {
    posted.length = 0;
    for (const app of appPanels) app.posted.length = 0;
    await action();
    await waitFor(() => api.panel().looks.density === density);
    const appearance = { type: "appearance", scheme: "auto", theme: "dark", palette: "schichtwerk", codeStyle: "tint", corners: "round", density, timestampAlign: "right", timestampGap: "4", timestampIndent: "0" };
    assert.deepEqual(posted.filter((message) => message.type === "appearance"), [appearance]);
    for (const app of appPanels) assert.deepEqual(app.posted.filter((message) => message.type === "appearance"), [appearance]);
    assert.equal(view.webview.html, panelHtmlBeforeSpacing, "spacing updates preserve the run panel document");
    assert.deepEqual(appPanels.map((app) => app.webview.html), appHtmlBeforeSpacing, "spacing updates preserve open app documents");
    assert.equal(api.panel().theme, "dark", "table spacing keeps the editor's color choice");
  };
  await applyDensity("spacious", () => receive({ type: "appearanceChanged", density: "spacious" }));
  assert.deepEqual(vscode.configurationWrites.at(-1), { key: "ragents.density", value: "spacious", target: vscode.ConfigurationTarget.Global });
  await applyDensity("compact", () => appPanels[1].receive({ type: "appearanceChanged", density: "compact" }));
  assert.deepEqual(vscode.configurationWrites.at(-1), { key: "ragents.density", value: "compact", target: vscode.ConfigurationTarget.Global });
  await applyDensity("comfortable", () => vscode.workspace.getConfiguration("ragents").update("density", "comfortable", vscode.ConfigurationTarget.Global));
  posted.length = 0;
  const assertAppReadiness = () => {
    const before = posted.length;
    observed.length = 0;
    for (const app of appPanels) app.receive({ type: "ready" });
    assert.equal(posted.length, before, "app readiness from either server leaves the primary panel untouched");
    assert.deepEqual(observed, [
      { connection: "first", message: { type: "ready" } },
      { connection: "second", message: { type: "ready" } },
    ], "app readiness remains observable by the host API");
  };
  assertAppReadiness();
  await api.selectEnvironment("second");
  posted.length = 0;
  await api.newRun("first", "ragents.reference.board");
  assertEnvironment(api, "first");
  assert.equal(posted.some((message) => message.type === "newRun"), false, "the new frame has not reported ready yet");
  assertAppReadiness();
  assert.deepEqual(ready(), [
    { type: "showPage", page: "start" },
    { type: "newRun", entryId: "ragents.reference.board",
      startOptions: { "ragents.workspace.binding": api.session("first").workspaceClient.binding(folder) } },
  ], "only primary-panel readiness consumes the queued new-run request");

  vscode.quickPicks.answers.push((items) => {
    assert.ok(items.filter((item) => item.choice).every((item) => item.choice.connection === "first"));
    return items.find((item) => item.choice?.entryId === "ragents.reference.board");
  });
  posted.length = 0;
  await vscode.commands.executeCommand("ragents.newRun");
  await waitFor(() => posted.some((message) => message.type === "newRun"));
  const newRun = posted.find((message) => message.type === "newRun");
  assert.deepEqual(newRun, { type: "newRun", entryId: "ragents.reference.board",
    startOptions: { "ragents.workspace.binding": api.session("first").workspaceClient.binding(folder) } });
  posted.length = 0;
  receive({ type: "runChanged", runId: "ui-created" });
  assert.equal(posted.some((message) => message.type === "selectRun"), false, "a UI-created run keeps its fresh start options without a host selection echo");
  assertAppReadiness();
  assert.deepEqual(ready(), [{ type: "selectRun", runId: "ui-created",
    startOptions: { "ragents.workspace.binding": api.session("first").workspaceClient.binding(folder) } }],
  "a reloaded frame gets the new run's workstation binding again, and app readiness does not redirect the selected run");
  receive({ type: "runChanged", runId: "other-run" });
  assert.deepEqual(ready(), [{ type: "selectRun", runId: "other-run" }], "another run does not inherit the new run's start options");

  await api.newRun("first", "ragents.reference.circle");
  assert.deepEqual(posted.find((message) => message.type === "newRun"), { type: "newRun", entryId: "ragents.reference.circle" }, "a template's fixed folder is not replaced with the workstation folder");
  await api.session("first").updateFolders([folder, otherFolder]);
  vscode.quickPicks.answers.push(undefined);
  posted.length = 0;
  receive({ type: "newRun", entryId: "ragents.reference.board" });
  await waitFor(() => posted.some((message) => message.type === "showPage" && message.notice === "Run start cancelled."));
  assert.equal(posted.some((message) => message.type === "newRun"), false);
  await api.session("first").updateFolders([folder]);

  const unavailableSession = api.session("first");
  const reconnect = unavailableSession.connect.bind(unavailableSession);
  vscode.quickPicks.answers.push(async (items) => {
    await api.disconnect("first");
    unavailableSession.connect = async () => {};
    return items.find((item) => item.choice?.entryId === "ragents.reference.board");
  });
  await vscode.commands.executeCommand("ragents.newRun");
  assert.ok(vscode.notifications.includes("RAgents: The server first is not connected."), "a disconnect during the native template picker reports a controlled error");
  assert.equal(managementState().notice, "The server first is not connected.");
  unavailableSession.connect = reconnect;
  await reconnect();
  await waitFor(() => unavailableSession.workspaceClient?.status.kind === "registered");

  posted.length = 0;
  await vscode.commands.executeCommand("ragents.selectEnvironment");
  assert.equal(posted.at(-1).dropdown.kind, "environments", "the environments open in the view instead of a native picker");
  assert.deepEqual(posted.at(-1).dropdown.state.connections.map((entry) => entry.name), ["first", "second"]);
  receive({ type: "ragents.panel", action: "selectEnvironment", name: "second" });
  await waitFor(() => api.activeEnvironment() === "second");
  assert.equal(assertEnvironment(api, "second").searchParams.has("run"), false);
  assert.deepEqual(ready(), [{ type: "showPage", page: "start" }]);
  assert.equal(view.badge.value, 5, "the badge does not include waiting inputs from the other connected server");
  assert.equal(vscode.contextValues.get("ragents.canCreate"), false);
  const picks = vscode.quickPicks.calls.length;
  posted.length = 0;
  await vscode.commands.executeCommand("ragents.newRun");
  await waitFor(() => vscode.notifications.includes("RAgents: The selected server does not allow new runs."));
  assert.equal(vscode.quickPicks.calls.length, picks, "new-run choices never fall back to another environment");
  assert.equal(posted.some((message) => message.type === "newRun"), false);

  api.selectRun("second", "run-a");
  assert.deepEqual(ready(), [{ type: "selectRun", runId: "run-a" }]);
  const secondFrame = view.webview.html;
  await vscode.commands.executeCommand("ragents.showRuns");
  assert.equal(view.webview.html, secondFrame, "Runs keeps the selected server frame and its plugin sources");
  assert.deepEqual(ready(), [{ type: "showPage", page: "runs" }]);
  posted.length = 0;
  receive({ type: "pageChanged", page: "start" });
  assert.equal(view.webview.html, secondFrame);
  assert.deepEqual(posted, [], "a server page change is observed without a navigation echo");
  assert.deepEqual(ready(), [{ type: "showPage", page: "start" }], "frame readiness restores the page selected in the server interface");
  const configured = (key) => vscode.workspace.getConfiguration("ragents").get(key);
  posted.length = 0;
  receive({ type: "appearanceChanged", scheme: "dark", palette: "midnight", corners: "tight" });
  await waitFor(() => configured("palette") === "midnight" && configured("corners") === "tight" && configured("theme") === "dark");
  assert.deepEqual([configured("codeStyle"), configured("density")], ["tint", "comfortable"], "only the changed looks reach the settings");
  assert.equal(view.webview.html, secondFrame, "a change made in the panel does not reload its frame");
  assert.deepEqual(posted.filter((message) => message.type === "appearance").at(-1),
    { type: "appearance", scheme: "dark", theme: "dark", palette: "midnight", codeStyle: "tint", corners: "tight", density: "comfortable", timestampAlign: "right", timestampGap: "4", timestampIndent: "0" });
  assert.ok(posted.some((message) => message.type === "theme" && message.theme === "dark"), "servers that only know the theme message still follow");
  posted.length = 0;
  receive({ type: "appearanceChanged", palette: "midnight", scheme: "dark" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(posted, [], "values that match the settings are neither written nor echoed");
  receive({ type: "appearanceChanged", palette: "sepia" });
  await waitFor(() => vscode.notifications.some((text) => text.includes("ragents.palette must be midnight, schichtwerk, graphite, or black")));
  assert.equal(configured("palette"), "midnight");
  receive({ type: "appearanceChanged", scheme: "auto", palette: "schichtwerk", corners: "round" });
  await waitFor(() => configured("palette") === "schichtwerk" && configured("corners") === "round" && configured("theme") === "auto");
  receive({ type: "pageChanged", page: "runs" });
  appPanels[0].receive({ type: "pageChanged", page: "start" });
  assert.deepEqual(ready(), [{ type: "showPage", page: "runs" }], "another environment cannot change the selected server page");
  await vscode.commands.executeCommand("ragents.showStart");
  assert.equal(view.webview.html, secondFrame);
  assert.deepEqual(ready(), [{ type: "showPage", page: "start" }]);
  receive({ type: "showStart", notice: "This run is no longer available to you." });
  assert.deepEqual(ready(), [{ type: "showPage", page: "start", notice: "This run is no longer available to you." }]);
  const refreshes = { first: 0, second: 0 };
  for (const name of ["first", "second"]) {
    const store = api.session(name).store;
    const refresh = store.refresh.bind(store);
    store.refresh = async () => { refreshes[name]++; await refresh(); };
  }
  posted.length = 0;
  await vscode.commands.executeCommand("ragents.refresh");
  await waitFor(() => refreshes.second === 1);
  assert.equal(refreshes.first, 0);
  assert.equal(posted.some((message) => message.type === "showPage"), false, "Refresh preserves the current server page");

  await vscode.commands.executeCommand("ragents.selectEnvironment");
  receive({ type: "ragents.panel", action: "page", page: "connections" });
  assert.equal(api.activeEnvironment(), "second");
  assert.doesNotMatch(view.webview.html, /<iframe/);
  assert.deepEqual(managementState().connections.map((entry) => entry.name), ["first", "second"]);
  await vscode.commands.executeCommand("ragents.showRuns");
  assert.equal(assertEnvironment(api, "second").searchParams.has("run"), false);
  assert.deepEqual(ready(), [{ type: "showPage", page: "runs" }], "a recreated frame restores the page after ready");
  await vscode.commands.executeCommand("ragents.showConnections");
  await vscode.commands.executeCommand("ragents.showStart");
  assertEnvironment(api, "second");
  assert.deepEqual(ready(), [{ type: "showPage", page: "start" }]);

  assert.equal(workspaceState.get("ragents.activeEnvironment"), "second");
  await stop();
  api = await extension.activate(context);
  await waitFor(() => ["first", "second"].every((name) => api.session(name)?.status.kind === "connected"
    && api.session(name)?.workspaceClient?.status.kind === "registered"));
  resolveView();
  assertEnvironment(api, "second");
  assert.equal(workspaceState.get("ragents.activeEnvironment"), "second", "reactivation restores the chosen environment instead of the first configured one");

  api.selectRun("second", "run-a");
  await api.panelAction({ action: "deleteRuns", name: "first", runIds: ["run-a"] });
  assertEnvironment(api, "second");
  assert.deepEqual(ready(), [{ type: "selectRun", runId: "run-a" }], "deleting the same run ID on another server leaves the current run open");
  assert.equal(api.session("first").store.runs.some((run) => run.id === "run-a"), false);
  assert.equal(api.session("second").store.runs.some((run) => run.id === "run-a"), true);
  await api.disconnect("first");
  assertEnvironment(api, "second");
  assert.equal(api.session("second").status.kind, "connected");
  assert.equal(api.session("second").workspaceClient.status.kind, "registered");
  assert.deepEqual(ready(), [{ type: "selectRun", runId: "run-a" }]);
  await api.connect("first");
  await api.disconnect("second");
  assert.equal(api.activeEnvironment(), "second", "a stopped environment remains selected");
  assert.doesNotMatch(view.webview.html, /<iframe/);
  assert.deepEqual(managementState().connections.map((entry) => entry.name), ["second"], "the unavailable environment never exposes another server's content");
  assert.equal(api.session("first").status.kind, "connected");
  assert.equal(vscode.contextValues.get("ragents.canCreate"), false);
  await vscode.commands.executeCommand("ragents.showStart");
  assert.deepEqual(managementState().connections.map((entry) => entry.name), ["second"]);
  await api.selectEnvironment("second");
  assertEnvironment(api, "second");
  api.selectRun("second", "run-a");
  await api.panelAction({ action: "deleteRuns", name: "second", runIds: ["run-a"] });
  assert.equal(api.session("second").store.runs.length, 0);
  assert.deepEqual(ready(), [{ type: "showPage", page: "runs" }], "deleting the open run stays on its own environment's Runs page");
  await api.panelAction({ action: "remove", name: "first" });
  await waitFor(() => api.session("first") === undefined);
  assertEnvironment(api, "second");
  await api.panelAction({ action: "remove", name: "second" });
  await waitFor(() => api.activeEnvironment() === undefined);
  assert.doesNotMatch(view.webview.html, /<iframe/);
  assert.deepEqual(managementState().connections, []);
  await stop();
};
process.on("unhandledRejection", (cause) => { console.error(cause); process.exit(4); });
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(6); });
`;

test("the built bundle loads, activates without node_modules next to it, and runs the actions of the panel page", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-bundle-"));
  try {
    copyExtension(directory);
    copyFileSync(path.join(extensionRoot, "package.json"), path.join(directory, "package.json"));
    writeFileSync(path.join(directory, "vscode.cjs"), VSCODE_STUB);
    writeFileSync(path.join(directory, "activate.cjs"), ACTIVATE);
    mkdirSync(path.join(directory, "host/apps/server/src"), { recursive: true });
    writeFileSync(path.join(directory, "host/package.json"), "{}");
    writeFileSync(path.join(directory, "host/apps/server/src/main.ts"), "");
    writeFileSync(path.join(directory, "host/ragents.config.core.ts"), "");
    writeFileSync(path.join(directory, "host/ragents.config.developer.ts"), "");
    const run = spawnSync(process.execPath, ["activate.cjs"], { cwd: directory, encoding: "utf8", timeout: 120_000 });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the extension asks once per missing workstation secret and sets it from the notification or Servers page", async () => {
  const token = { name: "EXAMPLE_TOKEN", label: "Issue tracker token", description: "Read issues." };
  const page = { name: "REPORT_KEY", label: "Report key", description: "Read reports.", url: "https://acme.example/tokens" };
  const legacy = { name: "LEGACY_TOKEN", label: "Legacy token", description: "Read issues." };
  const server = await startStubServer({ profile: stubProfile({ workstationSecrets: [token, page, legacy] }) });
  const other = await startStubServer({ profile: stubProfile({ workstationSecrets: [legacy] }) });
  const key = (name: string, url = server.url) => JSON.stringify(workstationSecretKey({ kind: "server", name: "acme", url }, name));
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-secrets-"));
  try {
    copyExtension(directory);
    copyFileSync(path.join(extensionRoot, "package.json"), path.join(directory, "package.json"));
    writeFileSync(path.join(directory, "vscode.cjs"), VSCODE_STUB);
    writeFileSync(path.join(directory, "check.cjs"), `${LOAD_EXTENSION}
settings["ragents.connections"] = [{ name: "acme", url: "${server.url}" }];
settings["ragents.hostEnvironment"] = ["LEGACY_TOKEN"];
const remembered = new Map();
context.globalState = { get: (key) => remembered.get(key), update: async (key, value) => remembered.set(key, value) };
secrets.set("${hostEnvironmentSecretKey(legacy.name)}", "legacy");
const prompts = [];
const inputs = [];
const opened = [];
vscode.window.showInformationMessage = async (text, ...actions) => {
  prompts.push([text, ...actions]);
  if (actions.includes("Copy host value")) return text.includes("${server.url}") ? "Copy host value" : undefined;
  return actions.includes("Open page") ? "Open page" : "Set";
};
vscode.window.showInputBox = async (options) => { inputs.push(options); return "example"; };
vscode.env.openExternal = async (uri) => { opened.push(uri.toString()); return true; };
const check = async () => {
  const api = await extension.activate(context);
  const rows = () => api.panel().connections[0].workstationSecrets;
  await waitFor(() => rows().filter((row) => row.set).length === 2 && opened.length);
  assert.deepEqual(prompts.slice(0, 2), [
    ["acme: Issue tracker token is missing. Read issues.", "Set"],
    ["acme: Report key is missing. Read reports.", "Set", "Open page"],
  ]);
  assert.ok(prompts[2].includes("Copy host value"));
  assert.equal(secrets.get(${key(legacy.name)}), "legacy");
  assert.equal(secrets.get("${hostEnvironmentSecretKey(legacy.name)}"), "legacy");
  assert.deepEqual(opened, ["https://acme.example/tokens"]);
  assert.equal(secrets.get(${key(token.name)}), "example");
  assert.equal(secrets.has("${hostEnvironmentSecretKey(token.name)}"), false);
  await api.disconnect("acme");
  await api.connect("acme");
  await waitFor(() => rows().some((row) => row.name === "REPORT_KEY"));
  assert.equal(prompts.length, 3);
  assert.deepEqual(rows().map((row) => row.set), [true, false, true]);
  const report = { connection: "acme", name: "REPORT_KEY" };
  await api.panelAction({ action: "openSecretPage", ...report });
  assert.equal(opened[1], "https://acme.example/tokens");
  await api.panelAction({ action: "setWorkstationSecret", ...report });
  assert.equal(rows()[1].set, true);
  await api.panelAction({ action: "removeWorkstationSecret", ...report });
  assert.equal(rows()[1].set, false);
  assert.deepEqual(settings["ragents.hostEnvironment"], ["LEGACY_TOKEN"]);
  assert.deepEqual(inputs.map((input) => input.password), [true, true]);
  vscode.quickPicks.answers.push((items) => items[1]);
  await vscode.commands.executeCommand("ragents.setSecret");
  assert.equal(rows()[1].set, true, "one server skips the server picker");
  await api.panelAction({ action: "addServer", name: "second", url: "${other.url}" });
  await waitFor(() => prompts.length === 4);
  assert.ok(prompts[3].includes("Copy host value"));
  assert.equal(secrets.has(${key(legacy.name, other.url)}), false, "dismissal does not copy a host value");
  vscode.quickPicks.answers.push((items) => {
    assert.deepEqual(items.map((item) => item.label), ["acme", "second"]);
    return items[1];
  }, (items) => {
    assert.deepEqual(items.map((item) => item.label), ["LEGACY_TOKEN", "Other name ..."]);
    return items[0];
  });
  await vscode.commands.executeCommand("ragents.setSecret");
  assert.equal(secrets.get(${key(legacy.name, other.url)}), "example");
  assert.equal(secrets.get(${key(legacy.name)}), "legacy");
  assert.equal(JSON.stringify(api.panel()).includes('"example"'), false);
  await api.panelAction({ action: "removeWorkstationSecret", connection: "second", name: "LEGACY_TOKEN" });
  await extension.deactivate();
  await extension.activate(context);
  await waitFor(() => prompts.length === 5);
  assert.deepEqual(prompts[4], ["second: Legacy token is missing. Read issues.", "Set"]);
  await extension.deactivate();
};
check().then(() => process.exit(0), (cause) => { console.error(cause); process.exit(1); });
`);
    await execute(process.execPath, ["check.cjs"], { cwd: directory, timeout: 30_000 });
  } finally {
    await other.close();
    await server.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the sharing bridge keeps saved server results open, refuses overlapping edits, and retains state after errors and closing", async (t) => {
  const manifest = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
  const users = [{ id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }];
  const initial: RunSharingResult = { sharing: { everyone: null, users: [{ userId: "bob", label: "Bob", access: "read" }] }, users };
  const next: RunSharing = { everyone: "read", users: [{ userId: "bob", access: "write" }, { userId: "carol", access: "read" }] };
  const saved: RunSharingResult = {
    sharing: { everyone: next.everyone, users: [{ userId: "bob", label: "Bob updated", access: "write" }, { userId: "carol", label: "Carol", access: "read" }] },
    users: [{ id: "bob", label: "Bob updated" }, { id: "carol", label: "Carol" }],
  };
  const refused: RunSharing = { everyone: "write", users: [{ userId: "carol", access: "write" }] };
  const late: RunSharing = { everyone: null, users: [{ userId: "carol", access: "write" }] };
  const final: RunSharingResult = { sharing: { everyone: null, users: [{ userId: "carol", label: "Carol", access: "write" }] }, users: saved.users };
  const loads: string[] = [];
  const saves: Array<{ runId: string; sharing: RunSharing }> = [];
  let result = initial;
  const server = await startStubServer({
    version: manifest.version as string,
    loginRequired: true,
    sharing: {
      load: (runId) => { loads.push(runId); return result; },
      save: (runId, sharing) => {
        saves.push({ runId, sharing });
        if (saves.length === 2) throw new DomainError("run-sharing-denied", "Sharing denied for this run", 403);
        result = saves.length === 1 ? saved : final;
        return result;
      },
    },
  });
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-sharing-bridge-"));
  try {
    const host = await workstationHosts(t, directory, [manifest.version as string]);
    writeFileSync(path.join(directory, "check.cjs"), CHECK_SHARING);
    const configuration = { url: server.url, token: SESSION_TOKEN, initial, next, saved, refused, late, final };
    const checked = await execute(process.execPath, ["check.cjs"], {
      cwd: directory, timeout: 60_000, env: { ...host.environment, RAGENTS_TEST_SHARING: JSON.stringify(configuration) },
    }).catch((cause: unknown) => { assert.fail(cause instanceof Error ? cause.message : String(cause)); });
    assert.equal(checked.stderr, "");
    assert.deepEqual(loads, ["run-a", "run-a", "run-a"]);
    assert.deepEqual(saves, [next, refused, late].map((sharing) => ({ runId: "run-a", sharing })), "each accepted edit replaces the complete sharing once");
  } finally {
    await server.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the title bar selects one server for Start, Runs, plugin sources, and new-run actions across reconnect and reactivation", async (t) => {
  const manifest = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
  const version = manifest.version as string;
  assert.ok(manifest.contributes.commands.some((entry: { command: string; icon?: string }) => entry.command === "ragents.switchRun" && entry.icon === "$(history)"));
  assert.deepEqual(manifest.contributes.menus["view/title"][0], { command: "ragents.switchRun", when: "view == ragents.runPanel", group: "navigation@0" });
  assert.ok(manifest.contributes.commands.some((entry: { command: string; icon?: string }) => entry.command === "ragents.selectEnvironment" && entry.icon === "$(server)"));
  assert.ok(manifest.contributes.commands.some((entry: { command: string; icon?: { light?: string; dark?: string } }) => entry.command === "ragents.selectEnvironmentLocal"
    && entry.icon?.light === "media/laptop-light.svg" && entry.icon?.dark === "media/laptop-dark.svg"));
  assert.ok(manifest.contributes.menus["view/title"].some((entry: { command: string; when: string; group: string }) =>
    entry.command === "ragents.selectEnvironment" && entry.when === "view == ragents.runPanel && !ragents.localSelected" && entry.group.startsWith("navigation@")), "remote selection is a visible button in the view title bar");
  assert.ok(manifest.contributes.menus["view/title"].some((entry: { command: string; when: string; group: string }) =>
    entry.command === "ragents.selectEnvironmentLocal" && entry.when === "view == ragents.runPanel && ragents.localSelected" && entry.group.startsWith("navigation@")), "local selection has its own laptop button");
  assert.deepEqual(manifest.contributes.menus["view/title"].map((entry: { command: string }) => entry.command),
    ["ragents.switchRun", "ragents.selectEnvironment", "ragents.selectEnvironmentLocal", "ragents.newRun", "ragents.refresh"], "the view title bar repeats nothing from the server header");
  const first = await startStubServer({ version, profile: stubProfile({
    product: { id: "first", title: "First workshop" },
    plugins: [{ id: "ragents.example-first", web: { entry: "/plugins/ragents.example-first/web/index.js" } }],
    startEntries: stubProfile().startEntries.map((entry) => entry.action === "script"
      ? { ...entry, fixedStartOptions: { "ragents.workspace.binding": { machine: "server", folder: "fresh" } } }
      : entry),
  }) });
  const second = await startStubServer({ version, loginRequired: true, userRights: ["runs.read", "runs.write", "runs.inspect", "runs.delete"], profile: stubProfile({
    product: { id: "second", title: "Second workshop" },
    plugins: [{ id: "ragents.example-second", web: { entry: "/plugins/ragents.example-second/web/index.js" } }],
  }) });
  first.setSessions([
    session({ pendingActions: 2 }),
    session({ id: "run-b", title: "Review", state: "idle", running: false, pendingActions: 0, updatedAt: Date.now() - 300_000,
      listDetails: [{ label: "Workspace", text: "/work/project", icon: "folder" }] }),
  ]);
  second.setSessions([session({ pendingActions: 5 })]);
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-environments-"));
  try {
    const host = await workstationHosts(t, directory, [version]);
    writeFileSync(path.join(directory, "check.cjs"), CHECK_ENVIRONMENTS);
    mkdirSync(path.join(directory, "other-workspace"));
    const configuration = { connections: [{ name: "first", url: first.url }, { name: "second", url: second.url }], token: SESSION_TOKEN };
    const result = await execute(process.execPath, ["check.cjs"], {
      cwd: directory, timeout: 60_000, env: { ...host.environment, RAGENTS_TEST_ENVIRONMENTS: JSON.stringify(configuration) },
    }).catch((cause: unknown) => { assert.fail(cause instanceof Error ? cause.message : String(cause)); });
    assert.equal(result.stderr, "");
  } finally {
    await Promise.all([first.close(), second.close()]);
    rmSync(directory, { recursive: true, force: true });
  }
});

const CHECK_WORKSTATION_HOSTS = `${LOAD_EXTENSION}
const configuration = JSON.parse(process.env.RAGENTS_TEST_WORKSTATIONS);
settings["ragents.connections"] = configuration.connections;
if (configuration.checkout) context.extensionPath = path.join(configuration.checkout, "apps/vscode");
settings["ragents.hostEnvironment"] = ["RAGENTS_RELEASES_URL"];
secrets.set(configuration.releasesSecret, configuration.releases);
vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(path.join(process.cwd(), "workspace")) }];
context.globalState.get = () => path.join(process.cwd(), "stale-host");
const progress = [];
const check = async () => {
  let api = await extension.activate(context);
  for (const session of api.sessions()) session.onChange(() => {
    const entry = session.snapshot();
    if (entry.status.kind === "starting") progress.push(entry.status.progress);
  });
  const settled = () => api.sessions().every((session) => ["registered", "failed"].includes(session.workspaceClient?.status.kind));
  await waitFor(settled);
  await api.panelAction({ action: "page", page: "connections" });
  const first = api.panel().connections;
  if (configuration.restart) {
    await extension.deactivate();
    api = await extension.activate(context);
    await waitFor(settled);
    await api.panelAction({ action: "page", page: "connections" });
  }
  const result = { first, final: api.panel().connections, progress, workspaces: api.sessions().map((session) => session.workspaceClient.status) };
  await extension.deactivate();
  console.log(JSON.stringify(result));
};
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(1); });
`;

const stubHostFiles = (version: string): { files: Readonly<Record<string, ReleaseFile>>; contribution: { plugin: string; revision: string } } => {
  const plugin = "acme.executor";
  const contribution = `export const version = ${JSON.stringify(version)};\nexport const executor = () => ({});\n`;
  return {
    files: {
      "package.json": { content: JSON.stringify({ name: "@schlenkr/ragents", version }) },
      "apps/server/src/main.ts": { content: "" },
      [HOST_API_RECORD_FILE]: { content: JSON.stringify({ version: HOST_API_VERSION }) },
      [`bundles/${plugin}/executor/index.mjs`]: { content: contribution },
    },
    contribution: { plugin, revision: createHash("sha256").update(contribution).digest("hex") },
  };
};

const stubHost = (directory: string, version: string): { plugin: string; revision: string } => {
  const { files, contribution } = stubHostFiles(version);
  for (const [file, { content }] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), content);
  }
  return contribution;
};

/** The release of a stub host for this machine; its runtime Node records each call and, started as host, announces RAGENTS_TEST_HOST_URL. */
const stubRelease = (releases: string, version: string, contained = version): Promise<string> => writeRelease(releases, version, machineTarget, {
  ...Object.fromEntries(Object.entries(stubHostFiles(contained).files).map(([file, entry]) => [`app/${file}`, entry])),
  [process.platform === "win32" ? "runtime/node.exe" : "runtime/bin/node"]: recordingNode,
});

/** The PATH of this machine without the folders that hold node or npm, as on a machine that never installed Node. */
const pathWithoutNode = (): string => (process.env.PATH ?? "").split(path.delimiter)
  .filter((directory) => directory && !["node", "npm"].some((name) => existsSync(path.join(directory, name)))).join(path.delimiter);

/** Windows runs no script as node.exe, so the fake runtime of a release cannot start there. */
const scriptRuntime = process.platform === "win32" ? "The fake runtime Node of a release is a script, which Windows cannot start." : false;

type WorkstationConnection = { name: string; url: string } | { name: string; profileFile: string };

const workstationHosts = async (t: TestContext, directory: string, versions: readonly string[], gate?: string) => {
  copyExtension(directory);
  copyFileSync(path.join(extensionRoot, "package.json"), path.join(directory, "package.json"));
  writeFileSync(path.join(directory, "vscode.cjs"), VSCODE_STUB);
  writeFileSync(path.join(directory, "check.cjs"), CHECK_WORKSTATION_HOSTS);
  mkdirSync(path.join(directory, "workspace"));
  const releases = path.join(directory, "releases");
  for (const version of versions) await stubRelease(releases, version);
  stubHost(path.join(directory, "stale-host"), "0.0.1");
  const served = await serveReleases(releases, gate);
  t.after(() => served.close());
  const calls = path.join(directory, "node-calls.jsonl");
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: pathWithoutNode(),
    HOME: directory,
    DATA_DIR: path.join(directory, "data"),
    RAGENTS_RELEASES_URL: served.url,
    RAGENTS_TEST_NODE_CALLS: calls,
  };
  assert.deepEqual(["node", "npm"].map((name) => findExecutable(name, environment)), [undefined, undefined], "the PATH has neither node nor npm");
  return {
    contributions: versions.map((version) => stubHostFiles(version).contribution),
    environment,
    releases,
    served,
    storage: path.join(realpathSync(directory), "storage/User/globalStorage/ragents"),
    nodeCalls: (): Array<{ node: string; args: string[]; cwd: string }> => existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [],
    /** Runs the extension with the mirror from the SecretStorage through ragents.hostEnvironment instead of its own environment. */
    run: async (configuration: { connections: WorkstationConnection[]; checkout?: string; restart?: boolean }, extra: NodeJS.ProcessEnv = {}) => {
      const { RAGENTS_RELEASES_URL: releasesUrl, ...inherited } = environment;
      const result = await execute(process.execPath, ["check.cjs"], {
        cwd: directory, timeout: 60_000,
        env: { ...inherited, ...extra, RAGENTS_TEST_WORKSTATIONS: JSON.stringify({ ...configuration, releases: releasesUrl, releasesSecret: hostEnvironmentSecretKey("RAGENTS_RELEASES_URL") }) },
      });
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout) as {
        first: Array<{ state: { kind: string }; problem?: string; versionNotice?: { text: string } }>;
        final: Array<{ state: { kind: string }; problem?: string }>;
        progress: (HostStartProgress | null)[];
        workspaces: Array<{ kind: string; message?: string }>;
      };
    },
  };
};

const CHECK_BUNDLED_SANDBOX = `${LOAD_EXTENSION}
const fs = require("node:fs");
const configuration = JSON.parse(process.env.RAGENTS_TEST_WORKSTATIONS);
settings["ragents.connections"] = configuration.connections;
settings["ragents.workstation.fullAccess"] = "allow";
settings["ragents.hostEnvironment"] = ["EXAMPLE_TOKEN"];
secrets.set("${hostEnvironmentSecretKey("EXAMPLE_TOKEN")}", "host");
vscode.window.showInputBox = async () => "first";
vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(path.join(process.cwd(), "workspace")) }];
const check = async () => {
  const api = await extension.activate(context);
  await api.panelAction({ action: "setWorkstationSecret", connection: "first", name: "EXAMPLE_TOKEN" });
  await waitFor(() => api.sessions().every((session) => session.workspaceClient?.status.kind === "registered"));
  await waitFor(() => fs.existsSync(path.join(process.cwd(), "complete")));
  await extension.deactivate();
};
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(1); });
`;

test("the bundled extension isolates commands and scopes Full access secrets to the requesting server", {
  skip: process.platform !== "darwin" && process.platform !== "linux" ? "The OS sandbox is available on macOS and Linux." : false,
}, async (t) => {
  if (process.platform === "linux" && spawnSync("sh", ["-c", "command -v bwrap && command -v socat && command -v rg"], { stdio: "ignore" }).status !== 0) {
    t.skip("Linux bundle execution needs bubblewrap, socat and ripgrep on PATH.");
    return;
  }
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-bundled-sandbox-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const manifest = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
  const host = await workstationHosts(t, directory, [manifest.version]);
  const server = await startStubServer({ version: manifest.version, contributions: host.contributions });
  t.after(() => server.close());
  const other = await startStubServer({ version: manifest.version, contributions: host.contributions });
  t.after(() => other.close());
  assert.equal(existsSync(path.join(directory, "node_modules")), false);
  for (const arch of ["arm64", "x64"]) {
    assert.ok(existsSync(path.join(directory, "vendor/seccomp", arch, "apply-seccomp")));
  }
  assert.ok(existsSync(path.join(directory, "vendor/java-proxy-agent/srt-proxy-agent.jar")));
  assert.match(readFileSync(path.join(extensionRoot, ".vscodeignore"), "utf8"), /^!dist\/vendor\/\*\*$/m);
  writeFileSync(path.join(directory, "check.cjs"), CHECK_BUNDLED_SANDBOX);
  const connections = [{ name: "first", url: server.url }, { name: "second", url: other.url }];
  const child = execute(process.execPath, ["check.cjs"], {
    cwd: directory, timeout: 60_000,
    env: { ...host.environment, HOME: directory, EXAMPLE_TOKEN: "inherited", RAGENTS_TEST_WORKSTATIONS: JSON.stringify({ connections }) },
  });
  const check = async (target: typeof server, level: "strict" | "full", expected: string) => {
    await waitFor(() => target.workspaceClients().size === 1, 30_000);
    const client = [...target.workspaceClients().keys()][0]!;
    const result = await target.workspaceConnection(client)!.call(workspaceClientContracts.execute, {
      runId: `bundle-${level}`, access: { level }, operation: "bash",
      cwd: path.join(directory, "workspace"), env: {}, input: { command: 'printf "%s" "${EXAMPLE_TOKEN-unset}"' },
    });
    assert.deepEqual((result.value as { content: unknown }).content, [{ type: "text", text: expected }]);
  };
  try {
    await check(server, "strict", "unset");
    await check(server, "full", "first");
    await check(other, "full", "inherited");
  } finally {
    writeFileSync(path.join(directory, "complete"), "");
    await child;
  }
});

test("a fresh machine without node and npm starts a local profile and registers a workstation from release archives, and reuses them after restart", {
  skip: scriptRuntime,
}, async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-fresh-machine-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const packaged = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8")).ragents.packageVersion as string;
  const host = await workstationHosts(t, directory, [packaged, "0.1.8"]);
  const local = await startStubServer({ version: packaged, contributions: [host.contributions[0]!], tokenGate: true });
  const remote = await startStubServer({ version: "0.1.8", contributions: [host.contributions[1]!] });
  t.after(() => Promise.all([local.close(), remote.close()]));
  const profileFile = path.join(directory, "profiles", "ragents.config.demo.ts");
  mkdirSync(path.dirname(profileFile));
  writeFileSync(profileFile, "export default {};\n");
  const result = await host.run({ connections: [{ name: "local", profileFile }, { name: "remote", url: remote.url }], restart: true },
    { RAGENTS_TEST_HOST_URL: local.url, RAGENTS_TEST_HOST_TOKEN: SESSION_TOKEN });
  assert.deepEqual(result.workspaces, [{ kind: "registered" }, { kind: "registered" }]);
  assert.deepEqual(result.final.map((entry) => entry.state.kind), ["connected", "connected"]);
  const reported = result.progress.filter((progress) => progress !== null);
  for (const version of [packaged, "0.1.8"]) {
    assert.ok(reported.some((progress) => progress.kind === "fetching" && progress.version === version && progress.downloadedBytes === progress.totalBytes),
      `the download of ${version} is reported to its end`);
    assert.ok(reported.some((progress) => progress.kind === "unpacking" && progress.version === version));
  }
  assert.ok(reported.some((progress) => progress.kind === "step" && progress.detail === "Provisioning workstation tools ..."));
  assert.deepEqual([...host.served.downloads()].sort(), [packaged, "0.1.8"].map((version) => `v${version}/ragents-${version}-${machineTarget}.tar.gz`).sort(),
    "each version is downloaded once and reused after the restart");
  const release = (version: string) => path.join(host.storage, "standalone", version);
  const started = host.nodeCalls().filter((call) => call.args.includes("src/main.ts"));
  assert.deepEqual(started, [1, 2].map(() => ({
    node: path.join(release(packaged), "runtime", "bin", "node"), args: ["--import", "tsx", "src/main.ts", "--port", "0"], cwd: path.join(release(packaged), "app", "apps", "server"),
  })), "the local host runs twice on the Node of its release");
  assert.ok(host.nodeCalls().some((call) => call.node === path.join(release("0.1.8"), "runtime", "bin", "node") && call.args.includes("--workspace")),
    "the workstation tools are provisioned with the Node of the server's release");
});

test("two servers select separate host versions instead of a remembered host", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-workstation-versions-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = await workstationHosts(t, directory, ["0.1.8", "0.2.0"]);
  const first = await startStubServer({ version: "0.1.8", contributions: [host.contributions[0]!] });
  const second = await startStubServer({ version: "0.2.0", contributions: [host.contributions[1]!] });
  t.after(() => Promise.all([first.close(), second.close()]));
  const result = await host.run({ connections: [{ name: "first", url: first.url }, { name: "second", url: second.url }] });
  assert.deepEqual(result.workspaces, [{ kind: "registered" }, { kind: "registered" }]);
  assert.deepEqual(host.served.downloads().map((download) => download.split("/")[0]).sort(), ["v0.1.8", "v0.2.0"]);
});

test("the extension's checkout replaces fetching, runs on node from the PATH, and mismatched versions or contribution states fail clearly", {
  skip: scriptRuntime,
}, async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-workstation-checkout-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = await workstationHosts(t, directory, ["0.1.8"]);
  const checkout = path.join(directory, "checkout");
  stubHost(checkout, "0.1.8");
  const stale = path.join(directory, "stale-host");
  for (const root of [checkout, stale]) {
    mkdirSync(path.join(root, "apps/vscode"), { recursive: true });
    copyFileSync(path.join(extensionRoot, "package.json"), path.join(root, "apps/vscode/package.json"));
  }
  const bin = path.join(directory, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "node"), recordingNode.content, { mode: recordingNode.mode });
  const developer = { PATH: `${bin}${path.delimiter}${host.environment.PATH}` };
  const server = await startStubServer({ version: "0.1.8", contributions: host.contributions });
  t.after(() => server.close());
  const connections = [{ name: "remote", url: server.url }];
  assert.deepEqual((await host.run({ connections, checkout }, developer)).workspaces, [{ kind: "registered" }]);
  assert.deepEqual(host.nodeCalls().map(({ node, cwd }) => ({ node, cwd })), [{ node: path.join(realpathSync(bin), "node"), cwd: path.join(realpathSync(checkout), "apps/server") }]);
  const mismatch = await host.run({ connections, checkout: stale }, developer);
  assert.equal(mismatch.workspaces[0]?.kind, "failed");
  assert.match(mismatch.first[0]!.versionNotice!.text, /host.*version 0\.0\.1, the server requires 0\.1\.8/);
  writeFileSync(path.join(checkout, "bundles/acme.executor/executor/index.mjs"), "export const executor = () => ({});\n");
  const drift = await host.run({ connections, checkout }, developer);
  assert.equal(drift.workspaces[0]?.kind, "failed");
  assert.match(drift.first[0]!.versionNotice!.text, /acme\.executor.*has the version.*required is/);
  assert.deepEqual(host.served.downloads(), []);
});

test("a tampered or mismatched release shows its cause on the Servers entry, leaves no host behind, and the repaired release registers", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-workstation-failure-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = await workstationHosts(t, directory, ["0.1.8"]);
  const server = await startStubServer({ version: "0.1.8", contributions: host.contributions });
  t.after(() => server.close());
  const connections = [{ name: "remote", url: server.url }];
  const archive = await stubRelease(host.releases, "0.1.8");
  writeFileSync(archive, Buffer.concat([readFileSync(archive), Buffer.from("tampered")]));
  const tampered = await host.run({ connections });
  assert.equal(tampered.workspaces[0]?.kind, "failed");
  assert.match(tampered.first[0]!.problem!, /Workspace not registered:.*Host 0\.1\.8 is unavailable: ragents-0\.1\.8-\S+ does not match the SHA-256 of its release manifest; nothing was unpacked/s);
  const reported = tampered.progress.filter((progress) => progress !== null);
  assert.ok(reported.some((progress) => progress.kind === "fetching" && progress.version === "0.1.8"));
  assert.ok(reported.every((progress) => progress.kind !== "unpacking"), "a rejected archive is never reported as unpacking");
  assert.equal(existsSync(path.join(host.storage, "standalone", "0.1.8")), false);
  await stubRelease(host.releases, "0.1.8", "0.0.1");
  const mismatched = await host.run({ connections });
  assert.equal(mismatched.workspaces[0]?.kind, "failed");
  assert.match(mismatched.first[0]!.problem!, /Host 0\.1\.8 is unavailable: ragents-0\.1\.8-\S+ contains RAgents 0\.0\.1, not 0\.1\.8/s);
  assert.equal(existsSync(path.join(host.storage, "standalone", "0.1.8")), false);
  await stubRelease(host.releases, "0.1.8");
  assert.deepEqual((await host.run({ connections })).workspaces, [{ kind: "registered" }]);
  assert.equal(host.served.downloads().length, 3);
});

const CHECK_NEW_RUN_BINDING = `${LOAD_EXTENSION}
const fs = require("node:fs");
const configuration = JSON.parse(process.env.RAGENTS_TEST_NEW_RUNS);
settings["ragents.connections"] = configuration.connections;
const folder = path.join(process.cwd(), "workspace");
const binding = "ragents.workspace.binding";
const posted = [];
const progress = [];
let receive;
const ignore = () => ({ dispose() {} });
vscode.window.withProgress = (options, task) => task({ report: (value) => progress.push({ title: options.title, message: value.message }) },
  { isCancellationRequested: false, onCancellationRequested: ignore });
const newRuns = () => posted.filter((message) => message.type === "newRun");
const workstations = () => posted.filter((message) => message.type === "workstation").map((message) => message.workstation);
const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
const refusedFromPanel = async (text) => {
  posted.length = 0;
  vscode.notifications.length = 0;
  receive({ type: "newRun" });
  await waitFor(() => vscode.notifications.includes("RAgents: " + text));
  assert.ok(posted.some((message) => message.type === "showPage" && message.page === "start" && message.notice === text), "Start names the cause");
  assert.deepEqual(newRuns(), [], "a refused new run never reaches the server interface");
};

const check = async () => {
  const api = await extension.activate(context);
  await waitFor(() => configuration.connections.every(({ name }) => api.session(name)?.status.kind === "connected"
    && api.session(name).store.startEntries.length === 2));
  vscode.providers.get("ragents.runPanel").resolveWebviewView({
    webview: { options: {}, html: "", cspSource: "vscode-webview:", asWebviewUri: (uri) => uri,
      onDidReceiveMessage: (listener) => { receive = listener; return ignore(); },
      postMessage: (message) => { posted.push(message); return Promise.resolve(true); } },
    onDidDispose: ignore,
    show() {},
  });
  receive({ type: "ready" });
  await waitFor(() => workstations().length > 0);
  assert.ok(workstations().every((workstation) => workstation === null), "without a folder the page gets no workstation");

  const noFolder = "Open a folder in VS Code first; a new run works in a folder of this window.";
  await assert.rejects(api.newRun("open"), (cause) => cause.message === noFolder);
  await refusedFromPanel(noFolder);
  posted.length = 0;
  await api.newRun("open", "ragents.reference.circle");
  assert.deepEqual(newRuns(), [{ type: "newRun", entryId: "ragents.reference.circle" }], "a template that fixes the workspace needs no folder");

  await api.session("remote").updateFolders([folder]);
  assert.equal(api.session("remote").workspaceClient.status.kind, "idle");
  await assert.rejects(api.newRun("remote"), /Workspace not registered: .*loopback connection/);

  const registering = api.session("open").updateFolders([folder]);
  await waitFor(() => {
    const status = api.session("open").workspaceClient.status;
    return status.kind === "preparing" && (status.progress.kind === "fetching" || status.progress.detail?.startsWith("Fetching host"));
  });
  posted.length = 0;
  const started = api.newRun("open");
  await pause();
  assert.deepEqual(newRuns(), [], "the new run waits for the workstation registration");
  assert.ok(progress.some((entry) => entry.title === "RAgents: open" && entry.message.startsWith("Fetching host")), "the wait shows what is being prepared");
  fs.writeFileSync(process.env.RAGENTS_TEST_DOWNLOAD_GATE, "");
  await started;
  await registering;
  assert.equal(api.session("open").workspaceClient.status.kind, "registered");
  const offered = { id: api.session("open").workspaceClient.id, label: api.session("open").workspaceClient.label, folders: [folder] };
  await waitFor(() => workstations().length > 0);
  assert.deepEqual(workstations(), [offered], "the page learns the workstation once it is registered");
  assert.deepEqual(newRuns(), [{ type: "newRun", startOptions: { [binding]: api.session("open").workspaceClient.binding(folder) } }]);

  await api.session("refusing").updateFolders([folder]);
  assert.equal(api.session("refusing").workspaceClient.status.kind, "failed");
  await assert.rejects(api.newRun("refusing"), (cause) => cause.message === "Workstation not registered: Not right now.");
  posted.length = 0;
  await api.selectEnvironment("refusing");
  receive({ type: "ready" });
  await waitFor(() => workstations().length > 0);
  assert.ok(workstations().every((workstation) => workstation === null), "a refused workstation is not offered");
  await refusedFromPanel("Workstation not registered: Not right now.");
  vscode.quickPicks.answers.push((items) => items.find((item) => item.choice && item.choice.entryId === undefined));
  vscode.notifications.length = 0;
  posted.length = 0;
  await vscode.commands.executeCommand("ragents.newRun");
  assert.deepEqual(vscode.notifications, ["RAgents: Workstation not registered: Not right now."], "the New run command reports the cause");
  assert.deepEqual(newRuns(), []);
  posted.length = 0;
  await api.newRun("refusing", "ragents.reference.circle");
  assert.deepEqual(newRuns(), [{ type: "newRun", entryId: "ragents.reference.circle" }], "the server's own template still starts without the workstation");
  await extension.deactivate();
};
process.on("unhandledRejection", (cause) => { console.error(cause); process.exit(4); });
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(6); });
`;

test("a new run in VS Code binds an open folder, waits for the workstation registration, and refuses with the cause otherwise", async (t) => {
  const manifest = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
  const version = manifest.version as string;
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-new-run-binding-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const gate = path.join(directory, "download-gate");
  const host = await workstationHosts(t, directory, [version], gate);
  const serverWorkspace = { "ragents.workspace.binding": { machine: "server", folder: "fresh" } };
  const profile = stubProfile({ startEntries: stubProfile().startEntries.map((entry) => entry.action === "script" ? { ...entry, fixedStartOptions: serverWorkspace } : entry) });
  const open = await startStubServer({ version, profile });
  const refusing = await startStubServer({ version, profile, refuseRegistration: { code: "workspace-client-busy", message: "Not right now." } });
  t.after(() => Promise.all([open.close(), refusing.close()]));
  writeFileSync(path.join(directory, "check.cjs"), CHECK_NEW_RUN_BINDING);
  const connections = [
    { name: "open", url: open.url },
    { name: "remote", url: open.url.replace("127.0.0.1", "[::ffff:127.0.0.1]") },
    { name: "refusing", url: refusing.url },
  ];
  const result = await execute(process.execPath, ["check.cjs"], {
    cwd: directory, timeout: 60_000,
    env: { ...host.environment, RAGENTS_TEST_DOWNLOAD_GATE: gate, RAGENTS_TEST_NEW_RUNS: JSON.stringify({ connections }) },
  }).catch((cause: unknown) => { assert.fail(cause instanceof Error ? cause.message : String(cause)); });
  assert.equal(result.stderr, "");
  assert.equal(host.served.downloads().length, 1, "the host is downloaded once");
});

const CHECK_LOCAL_RUNS = `${LOAD_EXTENSION}
const fs = require("node:fs");
const { acme, local, token } = JSON.parse(process.env.RAGENTS_TEST_LOCAL_RUNS);
settings["ragents.connections"] = [{ name: "acme", url: acme }];
vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(path.join(process.cwd(), "workspace")) }];
const posted = [];
const ignore = () => ({ dispose() {} });
const view = { visible: true, onDidDispose: ignore, show() {}, webview: { options: {}, html: "", cspSource: "vscode-webview:", asWebviewUri: (uri) => uri,
  onDidReceiveMessage: ignore, postMessage: (message) => { posted.push(message); return Promise.resolve(true); } } };
const dropdown = () => posted.findLast((message) => message.type === "ragents.dropdown")?.dropdown;
vscode.window.showErrorMessage = (message, ...choices) => { vscode.notifications.push(message); return Promise.resolve(choices[0]); };
const localSelected = () => vscode.contextValues.get("ragents.localSelected");
const check = async () => {
  const api = await extension.activate(context);
  await waitFor(() => api.session("acme")?.status.kind === "connected");
  vscode.providers.get("ragents.runPanel").resolveWebviewView(view);
  await vscode.commands.executeCommand("ragents.switchRun");
  await waitFor(() => dropdown()?.state.localHosts.length === 1);
  const [host] = dropdown().state.localHosts;
  assert.deepEqual([host.origin, host.connections, host.runs.map(({ id }) => id)], [{ profile: "demo", place: "command line" }, [], ["run-a"]], "the configured loopback server keeps to its own tab");
  assert.equal(localSelected(), false);
  assert.ok(!JSON.stringify(posted).includes(token) && !JSON.stringify(posted).includes(local), "neither token nor address reaches the page");

  await assert.rejects(api.panelAction({ action: "openLocalRun", pid: host.pid, runId: "unknown" }), /no longer running/);
  await api.panelAction({ action: "openLocalRun", pid: host.pid, runId: "run-a" });
  assert.equal(view.title, "RAgents: demo, command line");
  assert.ok(view.webview.html.includes(local));
  assert.equal(localSelected(), true);
  assert.equal(dropdown(), undefined);
  assert.deepEqual(vscode.configurationWrites, []);
  await vscode.workspace.getConfiguration("ragents").update("connections", settings["ragents.connections"]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(view.title, "RAgents: demo, command line", "a changed setting leaves the open run alone");

  await vscode.commands.executeCommand("ragents.showStart");
  assert.equal(view.title, "RAgents: acme", "Home leads back to the configured server");
  assert.equal(localSelected(), false);
  assert.equal(context.workspaceState.get("ragents.activeEnvironment"), "acme");

  await api.panelAction({ action: "openLocalRun", pid: host.pid, runId: "run-a" });
  await waitFor(() => fs.existsSync("connected"));
  fs.writeFileSync("close-host", "");
  await waitFor(() => vscode.notifications.includes("RAgents: demo, command line no longer answers."));
  await waitFor(() => dropdown()?.kind === "runs" && dropdown().state.localHosts.length === 0);
  assert.equal(view.title, "RAgents: acme", "the way back shows the configured server with the list open");
  await extension.deactivate();
};
process.on("unhandledRejection", (cause) => { console.error(cause); process.exit(4); });
check().then(() => process.exit(0), (cause) => { console.error(cause.stack ?? cause); process.exit(6); });
`;

test("the run history lists the runs of other local hosts and opens them without touching settings or registering a workstation", { timeout: 60_000 }, async (t) => {
  const version = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8")).version as string;
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-local-runs-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = await workstationHosts(t, directory, [version]);
  const acme = await startStubServer({ version, pid: process.ppid });
  const local = await startStubServer({ version, pid: process.pid, tokenGate: true });
  t.after(() => Promise.all([acme.close(), local.close().catch(() => undefined)]));
  const root = ragentsDataRoot(directory, process.platform, { LOCALAPPDATA: directory });
  const entry = { profile: "demo", dataDirectory: directory, folders: [], version, kind: "cli" as const, startedAt: new Date().toISOString() };
  registerHost({ ...entry, pid: process.ppid, url: acme.url }, root);
  registerHost({ ...entry, pid: process.pid, url: local.url, token: SESSION_TOKEN }, root);
  writeFileSync(path.join(directory, "check.cjs"), CHECK_LOCAL_RUNS);
  const control = setInterval(() => {
    if (local.subscribed().has("run:run-a") && !existsSync(path.join(directory, "connected"))) writeFileSync(path.join(directory, "connected"), "");
    if (!existsSync(path.join(directory, "close-host"))) return;
    clearInterval(control);
    void local.close();
  }, 20);
  t.after(() => clearInterval(control));
  const result = await execute(process.execPath, ["check.cjs"], {
    cwd: directory, timeout: 45_000,
    env: { ...host.environment, LOCALAPPDATA: directory, RAGENTS_TEST_LOCAL_RUNS: JSON.stringify({ acme: acme.url, local: local.url, token: SESSION_TOKEN }) },
  }).catch((cause: unknown) => { assert.fail(cause instanceof Error ? cause.message : String(cause)); });
  assert.equal(result.stderr.replaceAll("The server ended the event stream.\n", ""), "", "only the closed host is reported");
  assert.equal(local.workspaceClients().size, 0);
});
