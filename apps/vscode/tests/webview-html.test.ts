import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { runPanelPageUrl, isClipboardRunPanelMessage, isRunPanelClipboardMessage, isRunPanelHostMessage, isHostRunPanelMessage } from "@ragents/ui/run-panel/host-contract.ts";
import { errorHtml, frameHtml, panelHtml } from "../src/webview-html";
import { parseLooks, parseLookSetting, parseServerUrl, parseThemeSetting, resolveTheme } from "../src/settings";
import { appearanceChoiceIds, appearanceChoices, defaultAppearance } from "@ragents/ui/appearance-options.ts";

test("the webview hull frames run-panel.html of the server with a strict CSP and relays messages by origin", () => {
  const html = frameHtml({ serverUrl: "http://localhost:4710", query: { run: "run-a", host: "vscode", theme: "dark", access: "t/ok" }, nonce: "n0nce", title: "RAgents" });
  assert.match(html, /frame-src http:\/\/localhost:4710;/);
  assert.match(html, /script-src 'nonce-n0nce'/);
  assert.match(html, /src="http:\/\/localhost:4710\/run-panel.html\?run=run-a&amp;host=vscode&amp;theme=dark&amp;access=t%2Fok"/);
  assert.match(html, /const origin = "http:\/\/localhost:4710";/);
  assert.match(html, /if \(event\.origin !== origin\) return;/);
  assert.doesNotMatch(html, /localhost:4710\/\//);
});

test("the hull reads the clipboard for the framed run panel and keeps that message away from the extension", () => {
  const html = frameHtml({ serverUrl: "http://localhost:4710", query: { host: "vscode" }, nonce: "n0nce", title: "RAgents" });
  assert.match(html, /document\.execCommand\("paste"\)/);
  assert.match(html, /postMessage\(\{ type: "clipboardContent", id, text, files \}, origin\)/);
  assert.match(html, /if \(event\.data && event\.data\.type === "clipboardRead"\) readClipboard\(event\.data\.id\);/);
  assert.match(html, /else vscode\.postMessage\(event\.data\);/);
});

test("clipboard messages are validated on both sides of the hull", () => {
  assert.equal(isRunPanelClipboardMessage({ type: "clipboardRead", id: "1" }), true);
  assert.equal(isRunPanelClipboardMessage({ type: "clipboardRead" }), false);
  assert.equal(isClipboardRunPanelMessage({ type: "clipboardContent", id: "1", text: "", files: [] }), true);
  assert.equal(isClipboardRunPanelMessage({ type: "clipboardContent", id: "1" }), false);
  assert.equal(isClipboardRunPanelMessage({ type: "clipboardContent", id: "1", text: "", files: [new File(["image"], "image.png", { type: "image/png" })] }), true);
  assert.equal(isClipboardRunPanelMessage({ type: "clipboardContent", id: "1", text: "", files: [{}] }), false);
  assert.equal(isRunPanelHostMessage({ type: "clipboardRead", id: "1" }), false);
});

test("clipboard replies restore frame focus before returning text, including an empty clipboard", () => {
  const origin = "http://localhost:4710";
  const html = frameHtml({ serverUrl: origin, query: { host: "vscode" }, nonce: "test", title: "Clipboard" });
  for (const text of ["Pasted text", ""]) {
    const listeners: Array<(event: unknown) => void> = [];
    let focused: unknown;
    const replies: unknown[] = [];
    const field = { value: "", style: {}, addEventListener() {}, setAttribute() {}, focus() { focused = field; }, remove() { focused = undefined; } };
    const frame = {
      focus() { focused = frame; },
      contentWindow: { postMessage(message: unknown, target: string) {
        assert.equal(focused, frame);
        assert.equal(target, origin);
        replies.push(message);
      } },
    };
    const browser = { origin: "vscode-webview://test", addEventListener(type: string, listener: (event: unknown) => void) { if (type === "message") listeners.push(listener); } };
    const document = {
      getElementById: () => frame,
      createElement: () => field,
      body: { appendChild() {} },
      execCommand(command: string) { assert.equal(command, "paste"); assert.equal(focused, field); field.value = text; },
    };
    for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
      runInNewContext(script[1], { window: browser, document, acquireVsCodeApi: () => ({ postMessage() { assert.fail("Clipboard requests must stay in the shell."); } }) });
    }
    for (const listener of listeners) listener({ source: frame.contentWindow, origin, data: { type: "clipboardRead", id: "paste" } });
    assert.equal(JSON.stringify(replies), JSON.stringify([{ type: "clipboardContent", id: "paste", text, files: [] }]));
  }
});

test("run panel urls skip undefined parameters and support the app layout", () => {
  assert.equal(runPanelPageUrl("http://localhost:4710/", { layout: "app", run: "r", element: "board--main", host: "vscode" }), "http://localhost:4710/run-panel.html?layout=app&run=r&element=board--main&host=vscode");
  assert.equal(runPanelPageUrl("http://localhost:4710", { run: undefined }), "http://localhost:4710/run-panel.html");
});

test("both framed layouts carry table spacing while old URLs leave the saved value alone", () => {
  for (const layout of ["panel", "app"] as const) {
    const query = { layout, host: "vscode" as const, run: "run-a", timestampAlign: "left", timestampGap: "0", timestampIndent: "8", ...(layout === "app" ? { element: "board--main" } : {}) };
    for (const density of ["compact", "comfortable", "spacious", undefined] as const) {
      const html = frameHtml({ serverUrl: "http://localhost:4710/", query: { ...query, density }, nonce: "spacing", title: "Board" });
      const url = new URL(html.match(/<iframe[^>]+src="([^"]+)"/)![1]!.replaceAll("&amp;", "&"));
      assert.equal(url.searchParams.get("density"), density ?? null);
      assert.equal(url.searchParams.get("timestampAlign"), "left");
      assert.equal(url.searchParams.get("timestampGap"), "0");
      assert.equal(url.searchParams.get("timestampIndent"), "8");
      assert.equal(url.searchParams.get("layout"), layout);
      assert.equal(url.searchParams.get("run"), "run-a");
      assert.equal(url.searchParams.has("element"), layout === "app");
    }
  }
});

test("the run history stays with the local page: the server's interface neither receives it nor sends the page's actions", () => {
  const html = frameHtml({ serverUrl: "https://first.example", query: { host: "vscode" }, nonce: "history", title: "RAgents",
    page: { scriptUri: "https://file+.vscode-resource/panel.js", styleUri: "https://file+.vscode-resource/panel.css", cspSource: "https://*.vscode-cdn.net" } });
  assert.match(html, /style-src https:\/\/\*\.vscode-cdn\.net 'unsafe-inline'/);
  const listeners: Array<(event: unknown) => void> = [];
  const outgoing: unknown[] = [];
  const incoming: unknown[] = [];
  const loaded: string[] = [];
  const frame = { contentWindow: { postMessage(message: unknown) { outgoing.push(message); } } };
  const browser = { origin: "vscode-webview://test", addEventListener(type: string, listener: (event: unknown) => void) { if (type === "message") listeners.push(listener); }, removeEventListener() {} };
  const document = {
    getElementById: () => frame,
    createElement: (name: string) => ({ name, addEventListener() {} }),
    head: { append: (element: { name: string }) => loaded.push(element.name) },
    body: { append: (element: { name: string }) => loaded.push(element.name) },
  };
  for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
    runInNewContext(script[1], { window: browser, document, acquireVsCodeApi: () => ({ postMessage(message: unknown) { incoming.push(message); } }) });
  }
  assert.deepEqual(JSON.parse(JSON.stringify(incoming)), [{ type: "ragents.panel", action: "dropdownReady" }]);
  const history = { type: "ragents.dropdown", dropdown: { kind: "runs", state: { connections: [] } } };
  const forged = { type: "ragents.panel", action: "remove", name: "second" };
  for (const listener of listeners) listener({ source: frame.contentWindow, origin: "https://first.example", data: history });
  assert.deepEqual(loaded, [], "the server's interface cannot open it");
  incoming.length = 0;
  for (const listener of listeners) {
    listener({ origin: browser.origin, data: history });
    listener({ source: frame.contentWindow, origin: "https://first.example", data: forged });
  }
  assert.deepEqual(outgoing, []);
  assert.deepEqual(loaded, ["link"]);
  assert.deepEqual(incoming, []);
});

test("a server Start frame relays page and new-run actions only to its selected origin", () => {
  const origins = ["https://first.example", "https://second.example"];
  for (const origin of origins) {
    const html = frameHtml({ serverUrl: origin, query: { host: "vscode", connection: origin }, nonce: "switch", title: "RAgents" });
    const listeners: Array<(event: unknown) => void> = [];
    const outgoing: unknown[] = [];
    const incoming: unknown[] = [];
    const frame = { contentWindow: { postMessage(message: unknown, target: string) { outgoing.push({ message, target }); } } };
    const browser = { origin: "vscode-webview://test", addEventListener(type: string, listener: (event: unknown) => void) { if (type === "message") listeners.push(listener); } };
    for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
      runInNewContext(script[1], { window: browser, document: { getElementById: () => frame }, acquireVsCodeApi: () => ({ postMessage(message: unknown) { incoming.push(message); } }) });
    }
    const page = { type: "showPage", page: "runs" };
    for (const listener of listeners) listener({ origin: browser.origin, data: page });
    assert.deepEqual(outgoing, [{ message: page, target: origin }]);
    const start = { type: "newRun", entryId: "demo.board" };
    for (const listener of listeners) {
      listener({ source: frame.contentWindow, origin: origins.find((candidate) => candidate !== origin), data: start });
      listener({ source: frame.contentWindow, origin, data: start });
    }
    assert.deepEqual(incoming, [start], "events from another environment never cross the frame bridge");
    const appearance = { type: "appearance", scheme: "auto", theme: "dark", palette: "schichtwerk", codeStyle: "tint", corners: "round", density: "compact" };
    for (const listener of listeners) listener({ origin: browser.origin, data: appearance });
    assert.deepEqual(outgoing.at(-1), { message: appearance, target: origin });
    const changed = { type: "appearanceChanged", density: "spacious", timestampAlign: "left", timestampGap: "2", timestampIndent: "12" };
    for (const listener of listeners) {
      listener({ source: frame.contentWindow, origin: origins.find((candidate) => candidate !== origin), data: changed });
      listener({ source: frame.contentWindow, origin, data: changed });
    }
    assert.deepEqual(incoming, [start, changed], "spacing changes from another server are ignored too");
    assert.equal(new URL(html.match(/<iframe[^>]+src="([^"]+)"/)![1]!.replaceAll("&amp;", "&")).searchParams.has("run"), false);
  }
});

test("host messages are validated before they cross the bridge", () => {
  assert.equal(isHostRunPanelMessage({ type: "newRun", entryId: "ragents.reference.board" }), true);
  assert.equal(isHostRunPanelMessage({ type: "newRun", entryId: 3 }), false);
  assert.equal(isRunPanelHostMessage({ type: "newRun" }), true);
  assert.equal(isRunPanelHostMessage({ type: "newRun", entryId: "ragents.reference.board" }), true);
  assert.equal(isRunPanelHostMessage({ type: "newRun", entryId: "" }), false);
  assert.equal(isRunPanelHostMessage({ type: "newRun", entryId: 3 }), false);
  assert.equal(isHostRunPanelMessage({ type: "showPage", page: "start" }), true);
  assert.equal(isHostRunPanelMessage({ type: "showPage", page: "runs", notice: "Run removed." }), true);
  assert.equal(isHostRunPanelMessage({ type: "showPage", page: "connections" }), false);
  assert.equal(isHostRunPanelMessage({ type: "showPage", page: "run" }), false);
  assert.equal(isHostRunPanelMessage({ type: "showPage", page: "start", notice: 3 }), false);
  assert.equal(isRunPanelHostMessage({ type: "showPage", page: "start" }), false);
  assert.equal(isRunPanelHostMessage({ type: "openInCenter", runId: "r", elementId: "e", title: "" }), true);
  assert.equal(isRunPanelHostMessage({ type: "openInCenter", runId: "r" }), false);
  assert.equal(isRunPanelHostMessage({ type: "runChanged", runId: null }), true);
  assert.equal(isRunPanelHostMessage({ type: "openPage", url: "http://localhost:5173/", title: "Test bench" }), true);
  assert.equal(isRunPanelHostMessage({ type: "openPage", title: "Test bench" }), false);
  assert.equal(isRunPanelHostMessage({ type: "evil" }), false);
  assert.equal(isHostRunPanelMessage({ type: "theme", theme: "blue" }), false);
  const workstation = { id: "vscode-1", label: "Notebook", folders: ["/home/user/project"] };
  assert.equal(isHostRunPanelMessage({ type: "workstation", workstation }), true);
  assert.equal(isHostRunPanelMessage({ type: "workstation", workstation: null }), true);
  assert.equal(isHostRunPanelMessage({ type: "workstation" }), false);
  assert.equal(isHostRunPanelMessage({ type: "workstation", workstation: { ...workstation, folders: [] } }), false);
  assert.equal(isHostRunPanelMessage({ type: "workstation", workstation: { ...workstation, id: "" } }), false);
});

test("the panel and the host exchange the scheme and looks in checked messages", () => {
  const looks = { palette: "midnight", codeStyle: "tint", corners: "tight", density: "comfortable" };
  assert.equal(isHostRunPanelMessage({ type: "appearance", scheme: "auto", theme: "dark", ...looks }), true);
  assert.equal(isHostRunPanelMessage({ type: "appearance", scheme: "system", theme: "dark", ...looks }), false);
  assert.equal(isHostRunPanelMessage({ type: "appearance", scheme: "auto", theme: "auto", ...looks }), false);
  assert.equal(isHostRunPanelMessage({ type: "appearance", scheme: "auto", theme: "dark", palette: "midnight" }), false);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged", palette: "black" }), true);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged", scheme: "light", corners: "tight" }), true);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged" }), true);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged", scheme: "system" }), false);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged", palette: 3 }), false);
  assert.equal(isRunPanelHostMessage({ type: "appearanceChanged", density: "" }), false);
});

test("looks settings are parsed strictly, default when unset, and match the contributed settings", () => {
  const settings = { palette: "black", codeStyle: "outlined", corners: "tight", density: "spacious", timestampAlign: "left", timestampGap: "2", timestampIndent: "12" };
  assert.deepEqual(parseLooks((setting) => settings[setting as keyof typeof settings]), settings);
  assert.deepEqual(parseLooks((_, fallback) => fallback), defaultAppearance);
  assert.throws(() => parseLooks((setting) => setting === "corners" ? "square" : defaultAppearance[setting as keyof typeof defaultAppearance]), /ragents\.corners must be round, or tight, not "square"/);
  assert.throws(() => parseLookSetting("palette", undefined), /ragents\.palette must be midnight, schichtwerk, graphite, or black, not undefined/);
  const properties = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).contributes.configuration.properties;
  for (const [id, invalid] of [["timestampAlign", "bottom"], ["timestampGap", 4], ["timestampIndent", "2"]] as const)
    assert.throws(() => parseLooks((setting, fallback) => setting === id ? invalid : fallback), new RegExp(id));
  for (const id of appearanceChoiceIds) {
    const schema = properties[`ragents.${appearanceChoices[id].setting}`];
    assert.deepEqual(schema.enum, appearanceChoices[id].options.map((option) => option.value), `ragents.${appearanceChoices[id].setting} offers the options of the panel`);
    assert.equal(schema.default, defaultAppearance[id]);
    assert.deepEqual(schema.enumDescriptions, appearanceChoices[id].options.map((option) => option.description));
  }
});

test("settings are parsed strictly and the theme follows the editor only on auto", () => {
  assert.equal(parseServerUrl(" http://localhost:4710/ "), "http://localhost:4710");
  assert.throws(() => parseServerUrl("localhost:4710"), /http/);
  assert.throws(() => parseServerUrl("http://localhost:4710/app"), /path/);
  assert.equal(parseThemeSetting("dark"), "dark");
  assert.throws(() => parseThemeSetting("blue"), /auto, light, or dark/);
  assert.equal(resolveTheme("auto", "dark"), "dark");
  assert.equal(resolveTheme("light", "dark"), "light");
});

test("connection management loads the built web page from the extension and embeds the state", () => {
  const state = {
    theme: "dark" as const,
    page: "connections" as const,
    connections: [{ name: "core <local>", kind: "profile" as const, address: "/x/ragents.config.core.ts", route: { kind: "profile" as const, profile: "core" }, state: { kind: "stopped" as const }, runs: [], entries: [], canCreate: false }],
    profileSuggestions: [],
  };
  const html = panelHtml({ nonce: "n0nce", title: "RAgents", state, scriptUri: "https://file+.vscode-resource/dist/webview/panel.js", styleUri: "https://file+.vscode-resource/dist/webview/panel.css", cspSource: "https://file+.vscode-resource" });
  assert.match(html, /<html lang="en" data-host="vscode" data-theme="dark">/);
  assert.match(panelHtml({ nonce: "n0nce", title: "RAgents", state: { ...state, looks: { palette: "midnight", codeStyle: "outlined", corners: "tight", density: "spacious", timestampAlign: "left", timestampGap: "2", timestampIndent: "12" } }, scriptUri: "s", styleUri: "c", cspSource: "x" }),
    /<html lang="en" data-host="vscode" data-theme="dark" data-palette="midnight" data-code-style="outlined" data-corners="tight" data-density="spacious" data-timestamp-align="left" data-timestamp-gap="2" data-timestamp-indent="12">/);
  assert.match(html, /script-src 'nonce-n0nce'/);
  assert.match(html, /style-src https:\/\/file\+\.vscode-resource/);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/file\+\.vscode-resource\/dist\/webview\/panel\.css">/);
  assert.match(html, /<script type="module" nonce="n0nce" src="https:\/\/file\+\.vscode-resource\/dist\/webview\/panel\.js">/);
  assert.match(html, /<script type="application\/json" id="state">\{"theme":"dark"/);
  assert.match(html, /core \\u003clocal>/);
  assert.doesNotMatch(html, /iframe|frame-src/);
});

test("zoom is applied only by the outer hull and validates the initial setting", () => {
  const options = { serverUrl: "http://localhost:4710", query: { host: "vscode" as const }, nonce: "zoom", title: "RAgents", zoom: 125 };
  const html = frameHtml(options);
  assert.match(html, /--ragents-zoom:1\.25/);
  assert.match(html, /zoom:var\(--ragents-zoom\)/);
  assert.match(html, /height:100%;width:100%/);
  assert.match(html, /event\.data\?\.type !== "ragents.zoom"/);
  assert.throws(() => frameHtml({ ...options, zoom: 0 }), /ragents\.zoom/);
});

test("both hulls keep zoom separate from host typography and rem spacing", () => {
  const state = { theme: "dark" as const, page: "connections" as const, connections: [], profileSuggestions: [] };
  const panel = panelHtml({ nonce: "zoom", title: "RAgents", state, zoom: 90, scriptUri: "https://file+.vscode-resource/panel.js", styleUri: "https://file+.vscode-resource/panel.css", cspSource: "https://file+.vscode-resource" });
  const frame = frameHtml({ serverUrl: "http://localhost:4710", query: { host: "vscode" }, nonce: "zoom", title: "RAgents", zoom: 90 });
  for (const html of [panel, frame]) {
    assert.match(html, /html\{--ragents-zoom:0\.9;/);
    assert.match(html, /body\{zoom:var\(--ragents-zoom\);/);
    assert.match(html, /--host-font-size:var\(--vscode-chat-font-size,var\(--vscode-font-size,13px\)\)/);
    assert.match(html, /--host-font-family:var\(--vscode-chat-font-family,var\(--vscode-font-family,sans-serif\)\)/);
    assert.match(html, /--host-mono-family:var\(--vscode-editor-font-family,monospace\)/);
    assert.doesNotMatch(html, /[;{]font-size:/, "the hull binds typography tokens without changing the rem root");
  }
});

test("an invalid setting shows its error instead of an empty view", () => {
  const html = errorHtml({ nonce: "n0nce", title: "RAgents", message: "ragents.zoom must be between 50 and 200 percent, not 300 <b>" });
  assert.match(html, /RAgents: ragents\.zoom must be between 50 and 200 percent, not 300 &lt;b&gt;/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|<iframe/);
});
