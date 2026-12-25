import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { createSocket } from "node:dgram";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { WorkspaceOperationExecutor, executorMachine, sandboxToolsModule, workspaceProcessContext } from "@ragents/workspace-executor";
import type { Duplex } from "node:stream";
import type { Browser } from "playwright-core";
import { browserModule } from "../../../plugins/ragents.browser/executor/module.ts";
import { BrowserPages } from "../../../packages/browser/src/pages.ts";
import { launchChromium } from "../../../plugins/ragents.browser/executor/playwright.ts";
import { browserWording } from "../../../plugins/ragents.browser/executor/settings.ts";
import { RunBrowser } from "../../../plugins/ragents.browser/server/browser.ts";
import { hostRoot } from "../src/host-version.ts";

const fixture = `<!doctype html><html lang="en"><head><title>Browser-Test</title><link rel="icon" href="data:,"></head><body>
<h1>Review draft</h1>
<form><label for="title">Title</label><input id="title" name="title"><label for="kind">Kind</label><select id="kind" name="kind"><option>Bug</option><option>Feature</option></select><button>Save</button></form>
<p role="status">Not saved yet</p>
<button id="cookie">Set sign-in</button><button id="error">Raise error</button>
<button id="blocked" hidden>Never operable</button>
<div id="chart" style="width:120px;height:30px">Chart</div>
<div id="overflow" style="width:120px;overflow:hidden"><div style="width:260px">Clipped content</div></div>
<iframe title="Preview" srcdoc="<button onclick='this.textContent=&quot;Clicked in frame&quot;'>Save in frame</button>"></iframe>
<script>
document.querySelector('form').onsubmit = (event) => { event.preventDefault(); document.querySelector('[role=status]').textContent = document.querySelector('[name=title]').value + ': ' + document.querySelector('[name=kind]').value; };
document.querySelector('#cookie').onclick = () => { document.cookie = 'session=one'; };
document.querySelector('#error').onclick = () => { console.error('Intentional browser error'); };
document.querySelector('#chart').onclick = (event) => { event.currentTarget.textContent = 'Clicks: ' + event.detail; };
document.querySelector('#chart').ondblclick = (event) => { event.currentTarget.textContent = 'Marker placed'; };
</script></body></html>`;

/** The same path as in the server: the server part calls the browser module of its executor, which starts Chrome from this machine's host; the store is its root @documents. */
const serverBrowser = (documentsFor: (runId: string) => string) => {
  const executor = new WorkspaceOperationExecutor({
    contextFor: async (runId) => workspaceProcessContext({
      runId, cwd: tmpdir(), root: tmpdir(), home: { home: tmpdir() }, logDirectory: tmpdir(), hostRoot: hostRoot(),
      additionalRoots: [{ directory: documentsFor(runId), alias: "@documents" }],
    }),
    modules: [sandboxToolsModule, browserModule(executorMachine("/unused"), { timeoutMs: 2500, checkTimeoutMs: 500 })],
  });
  return { browser: new RunBrowser({ sandbox: executor, filesFor: async (runId) => documentsFor(runId) }), executor };
};

const stored = (documents: string, reference: string): string => path.join(documents, ...reference.slice("@documents/".length).split("/"));

test("a restricted real browser proxies redirects, frames, WebSockets and TURN without direct UDP or TCP", { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 30_000 }, async (t) => {
  let forbiddenHits = 0;
  let tcpHits = 0;
  let udpHits = 0;
  let stunHits = 0;
  let quicHits = 0;
  let originCredentials = 0;
  const forbidden = createServer((_request, response) => { forbiddenHits += 1; response.end("Forbidden fixture"); });
  const tcp = createTcpServer((socket) => { tcpHits += 1; socket.destroy(); });
  const udp = createSocket("udp4");
  udp.on("message", (message) => { udpHits += 1; if (message[0]! < 64) stunHits += 1; else quicHits += 1; });
  await Promise.all([
    new Promise<void>((resolve) => forbidden.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => tcp.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve)),
  ]);
  const forbiddenAddress = forbidden.address();
  const tcpAddress = tcp.address();
  assert.ok(forbiddenAddress && typeof forbiddenAddress === "object");
  assert.ok(tcpAddress && typeof tcpAddress === "object");
  const hidden = `http://127.0.0.1:${forbiddenAddress.port}`;
  const preview = createServer((request, response) => {
    if (request.url === "/challenge") {
      if (request.headers.authorization) originCredentials += 1;
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="fixture"' });
      response.end("Sign-in required");
      return;
    }
    if (request.url === "/redirect") { response.writeHead(302, { Location: `${hidden}/redirected` }); response.end(); return; }
    if (request.url === "/worker.js") { response.setHeader("Content-Type", "application/javascript"); response.end(`fetch('${hidden}/worker');`); return; }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><head><link rel="icon" href="data:,"></head><body>Preview fixture<img src="${hidden}/image"><iframe src="${hidden}/frame"></iframe></body>`);
  });
  const websocketSockets = new Set<import("node:stream").Duplex>();
  preview.on("upgrade", (request, socket) => {
    const key = request.headers["sec-websocket-key"];
    assert.equal(typeof key, "string");
    void import("node:crypto").then(({ createHash }) => {
      websocketSockets.add(socket);
      socket.once("close", () => websocketSockets.delete(socket));
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
    });
  });
  await new Promise<void>((resolve) => preview.listen(0, "127.0.0.1", resolve));
  const previewAddress = preview.address();
  assert.ok(previewAddress && typeof previewAddress === "object");
  const origin = `http://127.0.0.1:${previewAddress.port}`;
  let browser: Browser | undefined;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      for (const socket of websocketSockets) socket.destroy();
      forbidden.closeAllConnections();
      preview.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => forbidden.close(() => resolve())),
        new Promise<void>((resolve) => preview.close(() => resolve())),
        new Promise<void>((resolve) => tcp.close(() => resolve())),
        new Promise<void>((resolve) => udp.close(() => resolve())),
      ]);
    }
  });
  browser = await launchChromium(executorMachine("/unused"), hostRoot(), "network-fixture", 5000, async () => ({ allowedOrigins: [origin] }));
  const context = await browser.newContext({ serviceWorkers: "block" });
  t.diagnostic(`Chromium ${browser.version()}`);
  const page = await context.newPage();
  await page.goto(origin, { waitUntil: "networkidle", timeout: 5000 });
  assert.match(await page.locator("body").innerText(), /Preview fixture/);
  assert.equal(forbiddenHits, 0, "subresources and frames cannot bypass the proxy for loopback");
  const result = await page.evaluate(async ({ origin, hidden, tcpPort, udpPort }) => {
    const [allowedSocket, blockedSocket] = await Promise.all([origin.replace("http:", "ws:") + "/socket", hidden.replace("http:", "ws:") + "/socket"].map((url) => new Promise<string>((resolve) => {
      const socket = new WebSocket(url);
      const timeout = setTimeout(() => { socket.close(); resolve("timeout"); }, 3000);
      socket.onopen = () => { clearTimeout(timeout); socket.close(); resolve("opened"); };
      socket.onerror = () => { clearTimeout(timeout); resolve("blocked"); };
    })));
    const fetchResult = await fetch(`${hidden}/fetch`).then(() => "opened", () => "blocked");
    const challenge = await fetch(`${origin}/challenge`).then((response) => response.status);
    const worker = await navigator.serviceWorker.register(`${origin}/worker.js`).then((registered) => registered === undefined ? "blocked" : "registered", () => "blocked");
    const peer = new RTCPeerConnection({ iceServers: [
      { urls: `turn:127.0.0.1:${tcpPort}?transport=tcp`, username: "fixture", credential: "fixture" },
      { urls: `stun:127.0.0.1:${udpPort}` },
      { urls: `turn:127.0.0.1:${udpPort}?transport=udp`, username: "fixture", credential: "fixture" },
    ] });
    peer.createDataChannel("fixture");
    await peer.setLocalDescription(await peer.createOffer());
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 2000);
      peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") { clearTimeout(timeout); resolve(); } };
    });
    peer.close();
    const transport = new WebTransport(`https://127.0.0.1:${udpPort}/transport`);
    const webTransport = await Promise.race([transport.ready.then(() => "opened", () => "blocked"), new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 2000))]);
    transport.closed.catch(() => undefined);
    transport.close();
    return { allowedSocket, blockedSocket, fetchResult, challenge, worker, webTransport };
  }, { origin, hidden, tcpPort: tcpAddress.port, udpPort: udp.address().port });
  assert.deepEqual(result, { allowedSocket: "opened", blockedSocket: "blocked", fetchResult: "blocked", challenge: 401, worker: "blocked", webTransport: "blocked" });
  const redirected = await page.goto(`${origin}/redirect`, { timeout: 5000 }).then((response) => response?.status(), (error: Error) => { assert.match(error.message, /403|ERR_/); return 403; });
  assert.equal(redirected, 403);
  assert.equal(forbiddenHits, 0);
  assert.equal(tcpHits, 0, "TURN TCP does not connect directly around the HTTP proxy");
  assert.equal(udpHits, 0, `STUN, TURN UDP and WebTransport do not connect directly (STUN/TURN ${stunHits}, QUIC ${quicHits})`);
  assert.equal(originCredentials, 0, "an origin's authentication challenge never receives proxy credentials");
});

test("a real browser operates form and iframe, isolates cookies and checks screenshots and abort", { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 60_000 }, async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), "ragents-browser-live-"));
  const server = createServer((request, response) => {
    if (request.url === "/logo.svg") { response.writeHead(404); response.end(); return; }
    if (request.url === "/missing") { response.writeHead(503); response.end("Service missing"); return; }
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(request.url === "/cookie"
      ? `<!doctype html><head><link rel="icon" href="data:,"></head><body>${request.headers.cookie || "No sign-in"}</body>`
      : request.url === "/noisy" ? fixture.replace("<script>", '<img alt="Logo" src="/logo.svg"><script>')
        : request.url === "/large" ? fixture.replace("</body>", `${Array.from({ length: 100 }, (_, index) => `<p>Entry ${index} ${"x".repeat(350)}</p>`).join("")}</body>`)
          : fixture);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}`;
  await Promise.all(["one", "two"].map((runId) => mkdir(path.join(directory, runId))));
  const { browser, executor } = serverBrowser((runId) => path.join(directory, runId));
  context.after(async () => {
    await browser.shutdown();
    await executor.shutdown();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });

  const opened = await browser.navigate("one", url);
  assert.match(opened.snapshot, /Review draft/);
  assert.match(opened.snapshot, /\[ref=/);
  assert.equal(opened.title, "Browser-Test");
  await browser.type("one", { label: "Title" }, { text: "Old entry" });
  await browser.type("one", { label: "Title" }, { text: "New entry", slowly: true });
  await browser.selectOption("one", { label: "Kind" }, ["Feature"]);
  await browser.click("one", { role: "button", name: "Save" });
  await browser.check("one", { target: { role: "status" }, text: "New entry: Feature" });
  assert.ok(browser.evidence("one").checkedAt);
  const screenshot = await browser.takeScreenshot("one", { label: "Saved feature" });
  const bytes = await readFile(stored(path.join(directory, "one"), screenshot.reference));
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1920, 1080]);
  assert.equal((await browser.image("one")).length, bytes.length);
  assert.match(screenshot.url, /^\/api\/plugins\/ragents.documents\/runs\/one\/raw\/%40documents\/browser\//);
  assert.equal(browser.evidence("one").screenshots.length, 1);
  await assert.rejects(browser.image("other"), /no browser screenshot/);

  await browser.type("one", { label: "Title" }, { text: "Keyboard" });
  assert.equal(browser.evidence("one").checkedAt, undefined);
  assert.equal(browser.evidence("one").screenshots.length, 1);
  assert.equal(browser.evidence("one").currentScreenshots.length, 0);
  await browser.pressKey("one", undefined, "Enter");
  await browser.check("one", { text: "Keyboard: Feature" });
  await browser.type("one", { label: "Title" }, { text: "Submitted", submit: true });
  await browser.check("one", { target: { role: "status" }, text: "Submitted: Feature" });
  await browser.type("one", { label: "Title" }, { text: "Targeted" });
  await browser.pressKey("one", { label: "Title" }, "Enter");
  await browser.check("one", { target: { role: "status" }, text: "Targeted: Feature" });
  await assert.rejects(browser.check("one", { target: { role: "status" }, text: "Wrong result" }), /Expected text is missing/);
  assert.equal(browser.evidence("one").checkedAt, undefined);
  await browser.click("one", { frame: "iframe", role: "button", name: "Save in frame" });
  await browser.check("one", { target: { frame: "iframe", role: "button", name: "Clicked in frame" } });
  await browser.check("one", { frame: "iframe", text: "CLICKED IN FRAME" });
  await assert.rejects(browser.check("one", { text: "Clicked in frame" }), /0 matches for/);
  await assert.rejects(browser.check("one", { frame: "iframe", text: "Review draft" }), /0 matches for/);
  await assert.rejects(browser.click("one", { role: "button" }), /Target matches several elements[\s\S]*target.nth \(0-based\), first: true/);
  await assert.rejects(browser.check("one", {}), /at least/);
  await browser.check("one", { target: { role: "button" }, count: 3 });
  await browser.check("one", { target: { role: "button" }, count: 1, text: "save" });
  await browser.check("one", { target: { role: "button" }, count: 0, text: "Absent" });
  const wrongSelector = await browser.check("one", { target: { css: ".missing-selector" }, count: 0 });
  assert.match(wrongSelector.warnings?.[0] ?? "", /never matched.*wrong selector/);
  assert.equal((await browser.check("one", { target: { css: "#blocked" }, count: 0 })).warnings, undefined);
  assert.equal((await browser.check("one", { target: { role: "button" }, count: 0, text: "Absent" })).warnings, undefined);
  const measured = await browser.check("one", { target: { css: "#overflow" }, measure: true });
  assert.equal(measured.measurement?.box.width, 120);
  assert.equal(measured.measurement?.clientWidth, 120);
  assert.equal(measured.measurement?.scrollWidth, 260);
  assert.equal(measured.measurement?.overflowX, 140);
  const pageSize = await browser.check("one", { target: { css: "html" }, measure: true });
  assert.equal(pageSize.measurement?.clientWidth, 1920);
  assert.equal(pageSize.measurement?.overflowX, 0);
  const frameSize = await browser.check("one", { target: { frame: "iframe", role: "button" }, measure: true });
  assert.ok(frameSize.measurement && frameSize.measurement.box.x > 0 && frameSize.measurement.box.width > 0);
  await assert.rejects(browser.check("one", { target: { role: "button" }, count: 2, text: "Save" }), /Expected 2 visible matches, found 1/);
  await browser.check("one", { target: { role: "button" }, text: "Raise error" });
  await browser.check("one", { target: { role: "button", first: true } });
  await assert.rejects(browser.check("one", { target: { role: "button" }, count: 2 }), /Expected 2 visible matches, found 3/);
  await assert.rejects(browser.check("one", { target: { role: "button", first: true }, count: 1 }), /without nth or first/);
  const missingSince = Date.now();
  await assert.rejects(browser.check("one", { target: { role: "button", name: "Never shown" } }), /0 matches for/);
  assert.ok(Date.now() - missingSince < 1000, "missing targets fail before the check timeout");
  await browser.click("one", { css: "#chart" });
  await browser.check("one", { target: { css: "#chart" }, text: "Clicks: 1" });
  await browser.click("one", { css: "#chart" }, { clickCount: 2 });
  await browser.check("one", { target: { css: "#chart" }, text: "Marker placed" });
  await browser.click("one", { css: "#chart" }, { clickCount: 3 });
  await browser.check("one", { target: { css: "#chart" }, text: "Clicks: 3" });

  await browser.navigate("one", `${url}/noisy`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const logoCheck = await browser.check("one", { text: "Review draft" });
  assert.equal(logoCheck.errors.filter((error) => error.includes("/logo.svg")).length, 1);
  await assert.rejects(browser.check("one", { text: "Review draft", noErrors: true }), /logo.svg/);
  await browser.navigate("one", url);
  await browser.click("one", { role: "button", nth: 1 });
  await browser.navigate("one", `${url}/cookie`);
  await browser.check("one", { text: "session=one" });
  await browser.navigate("two", `${url}/cookie`);
  await browser.check("two", { text: "No sign-in" });
  await browser.resize("two", { width: 390, height: 844 });
  const narrow = await browser.takeScreenshot("two", { label: "Narrow" });
  const narrowBytes = await readFile(stored(path.join(directory, "two"), narrow.reference));
  assert.deepEqual([narrowBytes.readUInt32BE(16), narrowBytes.readUInt32BE(20)], [390, 844]);
  await browser.navigate("one", url);
  await browser.click("one", { role: "button", name: "Raise error" });
  const noisy = await browser.check("one", { text: "Review draft" });
  assert.ok(noisy.errors.some((error) => error.includes("Intentional browser error")));
  await assert.rejects(browser.check("one", { noErrors: true }), /Intentional browser error/);
  await browser.check("one", { text: "Review draft", noErrors: false });
  const missingActionSince = Date.now();
  await assert.rejects(browser.click("one", { role: "button", name: "Absent" }), (error: Error) => {
    assert.ok(error.message.split("\n").length <= 2);
    assert.doesNotMatch(error.message, /Call log|retrying click/);
    assert.match(error.message, /0 matches for.*Absent/);
    return true;
  });
  assert.ok(Date.now() - missingActionSince < 1000, "missing actions fail before the action timeout");
  assert.ok(browser.evidence("one").errors.some((error) => error.includes("Intentional browser error")));
  await assert.rejects(browser.navigate("one", `${url}/missing`), /HTTP 503/);

  const large = await browser.navigate("one", `${url}/large`);
  assert.ok(large.snapshot.length > 2000);
  const clickedLarge = await browser.click("one", { role: "button", name: "Set sign-in" });
  assert.ok(clickedLarge.truncated && clickedLarge.snapshot.length <= 2000);
  const resizedLarge = await browser.resize("one", { width: 1300, height: 800 });
  assert.ok(resizedLarge.truncated && resizedLarge.snapshot.length <= 2000);
  const full = await browser.snapshot("one");
  assert.ok(full.snapshot.length > 2000);
  assert.match(full.snapshot, /Entry 99/);
  await browser.check("one", { text: "Entry 99" });
  await browser.resize("one", { width: 390, height: 844 });
  assert.equal(browser.evidence("one").checkedAt, undefined, "resize invalidates layout evidence");
  assert.equal((await browser.check("one", { target: { css: "html" }, measure: true })).measurement?.clientWidth, 390);

  await browser.navigate("one", url);
  const abort = new AbortController();
  const pending = browser.click("one", { css: "#blocked" }, {}, { signal: abort.signal });
  const rejected = assert.rejects(pending, /closed|ended|abort/i);
  setTimeout(() => abort.abort(), 50);
  await rejected;
  await assert.rejects(browser.snapshot("one"), /No browser is open/);
  await browser.check("two", { text: "No sign-in" });
  await browser.close("two");
  await assert.rejects(browser.snapshot("two"), /No browser is open/);
  assert.ok((await browser.image("one")).length > 0);
  assert.equal(browser.evidence("one").screenshots.length, 1);
  assert.equal(browser.evidence("one").checkedAt, undefined);
  assert.equal(browser.evidence("one").url, undefined);
  const restored = new RunBrowser({ sandbox: executor, filesFor: async (runId) => path.join(directory, runId) });
  await restored.restore("one");
  assert.deepEqual(restored.evidence("one"), browser.evidence("one"));
  assert.equal((await restored.image("one")).length, bytes.length);
  await restored.shutdown();
});

/** Reports what the page sees of its connections and offers both kinds of dragging. */
const connected = `<!doctype html><html lang="en"><head><title>Connections</title><link rel="icon" href="data:,"></head><body>
<p id="socket">none</p><p id="stream">none</p><p id="network">online</p><p id="request">none</p><button>Load</button>
<div id="native" draggable="true" style="width:80px;height:30px">Native shift</div>
<div id="pointer" style="width:80px;height:30px;touch-action:none">Pointer shift</div>
<div id="line" style="width:400px;height:60px">Timeline</div><p id="dropped">nothing</p>
<script>
const show = (id, text) => { document.getElementById(id).textContent = text; };
const connect = () => {
  const socket = new WebSocket(location.origin.replace('http', 'ws') + '/socket');
  socket.onopen = () => show('socket', 'open');
  socket.onclose = (event) => { show('socket', 'closed ' + event.code); setTimeout(connect, 100); };
};
connect();
const stream = new EventSource('/stream');
stream.onmessage = () => show('stream', 'open');
stream.onerror = () => show('stream', 'interrupted');
addEventListener('offline', () => show('network', 'offline'));
addEventListener('online', () => show('network', 'online'));
document.querySelector('button').onclick = () => fetch('/ping').then((answer) => answer.text(), () => 'failed').then((text) => show('request', text));
const line = document.getElementById('line');
const at = (event) => Math.round(event.clientX - line.getBoundingClientRect().left);
line.ondragover = (event) => event.preventDefault();
line.ondrop = (event) => { event.preventDefault(); show('dropped', 'native at ' + at(event)); };
let moves = 0;
const pointer = document.getElementById('pointer');
pointer.onpointerdown = (event) => { moves = 0; pointer.setPointerCapture(event.pointerId); };
pointer.onpointermove = () => { moves += 1; };
pointer.onpointerup = (event) => show('dropped', (moves > 3 ? 'pointer at ' : 'too few moves at ') + at(event));
</script></body></html>`;

for (const restricted of [false, true]) {
  test(`two windows of a ${restricted ? "restricted" : "free"} real browser are separate users, and only the disconnected one loses its connections`, { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 40_000 }, async (t) => {
    const open = new Set<Duplex>();
    const server = createServer((request, response) => {
      if (request.url === "/stream") { response.writeHead(200, { "Content-Type": "text/event-stream" }); response.write("retry: 100\ndata: ready\n\n"); return; }
      if (request.url === "/ping") { response.end("answered"); return; }
      response.writeHead(200, { "Content-Type": "text/html", ...(request.headers.cookie ? {} : { "Set-Cookie": "seen=yes" }) });
      response.end(connected.replace("<title>Connections", `<title>${request.headers.cookie ? "Known" : "New"}`));
    });
    server.on("upgrade", (request, socket) => {
      open.add(socket);
      socket.on("error", () => socket.destroy()).on("close", () => open.delete(socket)).on("end", () => socket.destroy()).on("data", (frame) => { if (frame[0] === 0x88) socket.destroy(); });
      const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`;
    const machine = executorMachine("/unused");
    const policy = restricted ? async () => ({ allowedOrigins: [url] }) : undefined;
    const pages = new BrowserPages({
      wording: browserWording,
      launch: (runId) => launchChromium(machine, hostRoot(), runId, 5000, policy),
      timeoutMs: 5000, checkTimeoutMs: 3000,
    });
    t.after(async () => {
      await pages.shutdown();
      for (const socket of open) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const size = { width: 1280, height: 720 };
    const reads = (window: string, css: string, text: string) => pages.check("run", { target: { css }, text }, undefined, window);

    assert.equal((await pages.navigate("run", url, size, undefined, { disconnectable: true }, "anna")).result.title, "New");
    assert.equal((await pages.navigate("run", url, size, undefined, {}, "bob")).result.title, "New", "a window starts without the cookies of another one");
    assert.equal((await pages.navigate("run", url, size, undefined, {}, "bob")).result.title, "Known");
    for (const window of ["anna", "bob"]) {
      await reads(window, "#socket", "open");
      await reads(window, "#stream", "open");
    }
    assert.equal(open.size, 2);

    await pages.setNetworkState("run", "offline", undefined, "anna");
    await reads("anna", "#network", "offline");
    await reads("anna", "#socket", "closed 1006");
    await reads("anna", "#stream", "interrupted");
    await pages.click("run", { role: "button" }, 1, undefined, "anna");
    await reads("anna", "#request", "failed");
    assert.equal(open.size, 1, "the server loses the connection as well");
    await reads("bob", "#socket", "open");
    await pages.click("run", { role: "button" }, 1, undefined, "bob");
    await reads("bob", "#request", "answered");
    assert.deepEqual(pages.state("run", "anna")?.errors, [], "failures while offline are expected");

    await pages.setNetworkState("run", "online", undefined, "anna");
    await reads("anna", "#network", "online");
    await reads("anna", "#socket", "open");
    await reads("anna", "#stream", "open");
    await pages.click("run", { role: "button" }, 1, undefined, "anna");
    await reads("anna", "#request", "answered");

    for (const kind of ["native", "pointer"]) {
      await pages.drag("run", { startTarget: { css: `#${kind}` }, endTarget: { css: "#line" }, endPosition: { x: 300, y: 20 } }, undefined, "anna");
      await reads("anna", "#dropped", `${kind} at 300`);
      await pages.drag("run", { startTarget: { css: `#${kind}` }, endTarget: { css: "#line" } }, undefined, "bob");
      await reads("bob", "#dropped", `${kind} at 200`);
    }
    await pages.closeWindow("run", "anna");
    await reads("bob", "#socket", "open");
  });
}

test("a real browser accepts self-signed certificates on localhost, listed hosts or everywhere", { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 60_000 }, async (t) => {
  const address = Object.values(networkInterfaces()).flat().find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
  assert.ok(address, "This test needs a network address besides localhost");
  const directory = await mkdtemp(path.join(tmpdir(), "ragents-browser-certificate-"));
  const [key, cert] = [path.join(directory, "key.pem"), path.join(directory, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=fixture"], { stdio: "ignore" });
  const server = createSecureServer({ key: await readFile(key), cert: await readFile(cert) }, (request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><head><link rel="icon" href="data:,"></head><body><p>Secure ${request.url}</p>${request.url === "/outer" ? `<iframe src="https://${address}:${port()}/inner"></iframe>` : ""}</body>`);
  });
  const port = (): number => (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const previous = process.env.RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS;
  const { browser, executor } = serverBrowser(() => directory);
  t.after(async () => {
    await browser.shutdown();
    await executor.shutdown();
    if (previous === undefined) delete process.env.RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS; else process.env.RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS = previous;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const [local, remote] = [`https://localhost:${port()}/outer`, `https://${address}:${port()}/page`];
  const configure = (configured: string | undefined): void => { if (configured === undefined) delete process.env.RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS; else process.env.RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS = configured; };
  configure(undefined);
  assert.match((await browser.navigate("default", local)).snapshot, /Secure \/outer/);
  await assert.rejects(browser.navigate("default", remote), /is not trusted.*BROWSER_INSECURE_HOSTS/s);
  configure('["other.example.com"]');
  await assert.rejects(browser.navigate("unlisted", remote), /is not trusted.*BROWSER_INSECURE_HOSTS/s);
  assert.match((await browser.navigate("unlisted", local)).snapshot, /Secure \/outer/);
  for (const [run, configured] of [["listed", JSON.stringify([address])], ["everywhere", '["*"]']] as const) {
    configure(configured);
    assert.match((await browser.navigate(run, remote)).snapshot, /Secure \/page/);
    await browser.navigate(run, local);
    await browser.check(run, { text: "Secure /inner", frame: "iframe" });
  }
});
