import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Locator, type Page } from "playwright-core";
import { STARTUP_SETTLE_MS } from "../../../plugins/ragents.orchestration/web/run-panel/run-panel-startup.ts";
import { tailwindPlugin } from "./tailwind-plugin";
import type {} from "./run-panel-start-fixture";

const activationOverride = `import { useEffect, useState } from "react";
export const usePluginActivation = () => {
  const [state, setState] = useState(window.runStartFixture.activation);
  useEffect(() => window.runStartFixture.onActivation(setState), []);
  return state;
};`;

const center = async (locator: Locator) => {
  const box = await locator.boundingBox();
  assert.ok(box, "The loading state is visible.");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Builds the fixture once and returns the address of its page. */
const buildFixture = async (): Promise<string> => {
  await mkdir("/private/tmp/ragents-run-panel-start", { recursive: true });
  const directory = await mkdtemp("/private/tmp/ragents-run-panel-start/browser-");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const source = `${root}apps/web/src`;
  await build({
    entryPoints: [fileURLToPath(new URL("run-panel-start-fixture.tsx", import.meta.url))],
    bundle: true, platform: "browser", format: "iife", jsx: "automatic", outfile: `${directory}/fixture.js`,
    plugins: [
      { name: "start-fixture-services", setup(builder) {
        builder.onLoad({ filter: /\/src\/PluginActivation\.ts$/ }, () => ({ contents: activationOverride, loader: "js", resolveDir: source }));
        builder.onLoad({ filter: /\/src\/rpc\.ts$/ }, () => ({ contents: 'export const rpc = { call: (...args) => window.runStartFixture.call(...args), subscribe: (...args) => window.runStartFixture.subscribe(...args) };' }));
      } },
      tailwindPlugin([source, `${root}plugins/ragents.orchestration/web`]),
    ], logLevel: "silent",
  });
  await writeFile(`${directory}/index.html`, '<!doctype html><html><head><link rel="stylesheet" href="fixture.css"><style>html,body{height:100%;margin:0}#root{height:100%}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
  return `file://${directory}/index.html`;
};

let fixtureUrl: Promise<string> | undefined;
const launchBrowser = () => chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });

const chooseTemplate = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};

test("where the host draws the menu, the Runs button opens it on the Runs page, on a plugin page and in a run", {
  skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 60_000,
}, async () => {
  const url = await (fixtureUrl ??= buildFixture());
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 700 } });
    await page.goto(`${url}?host-runs&pages`);
    const button = page.getByRole("button", { name: "Runs", exact: true });
    const opened = () => page.evaluate(() => window.runStartFixture.notifications.filter(({ type }) => type === "openRuns").length);
    const check = async (current: string | null, count: number) => {
      assert.equal(await button.count(), 1, "one Runs button");
      assert.equal(await button.getAttribute("aria-current"), current);
      await button.click();
      assert.equal(await opened(), count);
    };
    const existing = page.getByRole("list", { name: "Runs", exact: true }).getByRole("button", { name: /Existing run/ });
    await existing.waitFor();
    await check("page", 1);
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("heading", { name: "Reports", exact: true }).waitFor();
    await check(null, 2);
    assert.equal(await page.getByRole("heading", { name: "Reports", exact: true }).count(), 1, "the page stays below the menu");
    await page.getByRole("button", { name: "Open existing run", exact: true }).click();
    await page.getByRole("heading", { name: "Reports", exact: true }).waitFor({ state: "detached" });
    await check(null, 3);
  } finally { await browser.close(); }
});

for (const host of ["browser", "vscode"] as const) {
  test(`a plugin page lists metadata from all visible runs and opens the selected run in ${host}`, {
    skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000,
  }, async () => {
    const url = await (fixtureUrl ??= buildFixture());
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${url}?host=${host}&documents`);
      const section = page.getByRole("region", { name: "Work documents", exact: true });
      await page.getByRole("list", { name: "Runs", exact: true }).waitFor();
      const rows = page.getByRole("list", { name: "Runs", exact: true }).getByRole("listitem").filter({ has: page.getByRole("button") });
      assert.equal(await rows.count(), 7);
      assert.equal(await section.count(), 0);
      await page.locator("header").first().getByRole("button", { name: "Documents", exact: true }).click();
      await section.waitFor();
      assert.deepEqual(await section.getByRole("button").allTextContents(), Array.from({ length: 6 }, (_, index) => `Work note ${index} - Document run ${index}`));
      await section.getByRole("button", { name: "Work note 5 - Document run 5", exact: true }).click();
      await page.waitForFunction(() => window.runStartFixture.activeRun() === "document-run-5");
      assert.equal(await section.count(), 0, "opening a document uses the run navigation and leaves its page");
      await page.locator("header").first().getByRole("button", { name: "Home", exact: true }).click();
      await page.getByRole("list", { name: "Runs", exact: true }).getByRole("button", { name: "Document run 0", exact: true }).click();
      await page.waitForFunction(() => window.runStartFixture.activeRun() === "document-run-0");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test("the VS Code panel starts on the server's Runs view and keeps one loading state from a start click to the first content", {
  skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000,
}, async () => {
  const url = await (fixtureUrl ??= buildFixture());
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 820 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const notice = page.locator("[data-startup]");
    const titleOf = () => notice.locator("strong").textContent();
    const detailOf = () => notice.locator("p").textContent();
    const waitForTitle = (title: string) => page.waitForFunction((expected) => document.querySelector("[data-startup] strong")?.textContent === expected, title);
    const settle = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const chat = (event: unknown) => page.evaluate((payload) => window.runStartFixture.chat(payload), event);
    const startPage = page.locator('main[data-page="runs"]:visible');

    await page.goto(`${url}?profile=pending`);
    await notice.waitFor();
    assert.equal(await titleOf(), "Loading profile");
    assert.equal(await notice.getAttribute("data-startup"), "working");
    assert.equal(await notice.locator("[role=progressbar]").count(), 1, "Loading the profile shows the same progress as the run.");
    await page.evaluate(() => window.runStartFixture.activate());
    await startPage.getByRole("button", { name: "Templates", exact: true }).waitFor();
    assert.equal(await notice.count(), 0, "Without a run, VS Code shows the server's Runs view immediately.");
    assert.ok((await page.evaluate(() => window.runStartFixture.notifications)).some((message) => message.type === "ready"));

    await page.evaluate(() => { window.runStartFixture.holdStart = true; });
    await chooseTemplate(page, "Start Setup template");
    await page.waitForFunction(() => window.runStartFixture.calls.includes("ragents.chat.start"));
    assert.equal(await titleOf(), "Starting run");
    assert.equal(await detailOf(), "Starting the template.");
    assert.equal(await page.getByRole("region", { name: "Run title bar" }).getByRole("heading").textContent(), "Setup template");
    const launching = await center(notice);
    const launchingHeader = await page.locator("header").boundingBox();
    const statusBar = await page.getByRole("contentinfo", { name: "Run status bar" }).boundingBox();
    assert.ok(statusBar, "The pending panel reserves the run status bar.");
    assert.equal(await startPage.count(), 0, "The run takes the place of Start while it launches.");
    assert.ok((await page.evaluate(() => window.runStartFixture.notifications)).some((message) => message.type === "newRun" && message.entryId === "start.script"), "The start click asks the extension to apply its workstation selection.");

    await page.evaluate(() => window.runStartFixture.releaseStart());
    await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
    await waitForTitle("Loading run");
    const loading = await center(notice);
    const loadingHeader = await page.locator("header").boundingBox();
    assert.deepEqual(await page.getByRole("contentinfo", { name: "Run status bar" }).boundingBox(), statusBar, "The status bar keeps its space when the run opens.");
    assert.ok(launchingHeader && loadingHeader);
    assert.ok(Math.abs(loading.x - launching.x) < 1 && Math.abs(loading.y - launching.y - (loadingHeader.height - launchingHeader.height) / 2) < 1,
      `The run view keeps the loading state centered below its wrapping header: ${JSON.stringify({ launching, loading, launchingHeader, loadingHeader })}.`);
    assert.equal(await page.locator("textarea").count(), 1, "The chat input stays below the loading state.");

    await chat({ kind: "status", running: false, startup: { status: "preparing", message: "Preparing the working directory." } });
    await chat({ kind: "replay-end", conversationId: null });
    await waitForTitle("Preparing run");
    assert.equal(await detailOf(), "Preparing the working directory.");
    await chat({ kind: "system", text: "Workspace: /home/user/project" });
    await settle();
    assert.equal(await titleOf(), "Preparing run", "A system line does not end the setup.");
    await page.locator("textarea").fill("Noted in advance");
    assert.equal(await page.locator("textarea").inputValue(), "Noted in advance", "The chat input stays usable while the run is set up.");

    await chat({ kind: "status", running: true });
    await waitForTitle("Setting up the run");
    await chat({ kind: "status", running: false });
    await settle();
    assert.equal(await titleOf(), "Setting up the run", "A gap before the run view catches up does not flicker.");
    await page.waitForFunction(() => document.querySelector("[data-startup]") === null, undefined, { timeout: STARTUP_SETTLE_MS + 1000 });
    await chat({ kind: "status", running: true });
    await waitForTitle("Setting up the run");

    await page.evaluate(() => { window.runStartFixture.elements = [{ id: "start.app--main", title: "Setup" }]; });
    await chat({ kind: "plugin", pluginId: "start", type: "app-ready" });
    await page.getByRole("group", { name: "Layout actions", exact: true }).getByRole("button", { name: "Setup", exact: true }).waitFor();
    assert.equal(await notice.count(), 0, "The first mini-app ends the loading state.");
    await page.evaluate(() => { window.runStartFixture.elements = []; });
    await chat({ kind: "status", running: true });
    await settle();
    assert.equal(await notice.count(), 0, "Once content was shown, later work brings no loading state back.");
    assert.equal(await startPage.count(), 0, "A running run does not show the home run list.");

    await page.goto(url);
    await startPage.waitFor();
    await page.evaluate(() => window.runStartFixture.command({ type: "newRun" }));
    await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
    await waitForTitle("Loading run");
    assert.equal(await page.getByRole("region", { name: "Run title bar" }).getByRole("button", { name: "New run", exact: true }).textContent(), "New run");
    await chat({ kind: "status", running: false });
    await chat({ kind: "replay-end", conversationId: null });
    await settle();
    assert.equal(await notice.count(), 0, "An idle free run shows no loading state once connected.");
    await page.waitForTimeout(STARTUP_SETTLE_MS + 200);
    assert.equal(await notice.count(), 0, "Nor does one appear later.");
    assert.equal(await page.locator("textarea").isEnabled(), true);

    await page.evaluate(() => {
      window.runStartFixture.holdStart = false;
      window.runStartFixture.command({ type: "selectRun", runId: null });
      window.runStartFixture.command({ type: "newRun", entryId: "start.script" });
    });
    await waitForTitle("Loading run");
    await chat({ kind: "status", running: false, startup: { status: "failed", message: "The package is missing." } });
    await chat({ kind: "replay-end", conversationId: null });
    await waitForTitle("The run could not be prepared");
    assert.equal(await notice.getAttribute("role"), "alert");
    assert.equal(await detailOf(), "The package is missing.", "A failed setup shows its reason at the same place.");

    await page.evaluate(() => {
      window.runStartFixture.command({ type: "selectRun", runId: null });
      window.runStartFixture.command({ type: "newRun", entryId: "start.script" });
    });
    await waitForTitle("Loading run");
    await chat({ kind: "status", running: false, startup: { status: "preparing", message: "Preparing run." } });
    await chat({ kind: "replay-end", conversationId: null });
    await waitForTitle("Preparing run");
    await chat({ kind: "user", text: "Please get started" });
    await page.waitForFunction(() => document.querySelector("[data-startup]") === null);
    assert.equal(await startPage.count(), 0);

    await page.goto(`${url}?rights=runs.read`);
    await startPage.waitFor();
    await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.script" }));
    await page.getByRole("alert").filter({ hasText: "New runs are not enabled for this user account." }).waitFor();
    assert.equal(await startPage.isVisible(), true, "A refused start leaves the server's Runs view visible.");
    await page.locator("header").first().getByRole("button", { name: "Home", exact: true }).click();
    assert.ok((await page.evaluate(() => window.runStartFixture.notifications)).some((message) => message.type === "showStart"), "The refusal leads back home.");

    await page.goto(`${url}?rights=runs.read,runs.write`);
    await startPage.waitFor();
    await page.evaluate(() => window.runStartFixture.command({ type: "newRun" }));
    await page.getByRole("alert").filter({ hasText: "Free runs are not enabled for this user account." }).waitFor();
    await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.script" }));
    await page.waitForFunction(() => window.runStartFixture.calls.includes("ragents.chat.start"));
    await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
    assert.equal(await startPage.count(), 0);

    await page.clock.install();
    await page.goto(url);
    await startPage.waitFor();
    await page.clock.fastForward(5100);
    assert.equal(await notice.count(), 0, "An idle server page has no timed-out host waiting state.");
    assert.equal(await startPage.isVisible(), true);

    await page.goto(`${url}?host=browser`);
    await page.getByText("Existing run").waitFor();
    assert.equal(await notice.count(), 0, "The browser shows the same Runs view without a run.");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

/** A fixture page in VS Code, ready for commands from the extension. */
const withPanel = async (run: (page: Page) => Promise<void>, query = "") => {
  const url = await (fixtureUrl ??= buildFixture());
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 820 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${url}${query}`);
    await page.waitForFunction(() => window.runStartFixture.notifications.some((message) => message.type === "ready"));
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
};
const starts = (page: Page) => page.evaluate(() => window.runStartFixture.starts);
const activeRun = (page: Page) => page.evaluate(() => window.runStartFixture.activeRun());
const pause = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));
const browserOnly = { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000 };

test("the narrow Runs view offers only permitted starts", browserOnly, async () => {
  for (const rights of ["runs.read", "runs.read,runs.write"]) {
    await withPanel(async (page) => {
      await page.getByRole("tablist", { name: "Run views" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "New chat", exact: true }).count(), 0);
      const templates = page.getByRole("button", { name: "Templates", exact: true });
      if (rights === "runs.read") assert.equal(await templates.count(), 0);
      else {
        await templates.click();
        await page.getByRole("menuitem", { name: "Set up Round with a guide", exact: true }).waitFor();
        assert.equal(await page.getByRole("menuitem", { name: /^(Set up|Start) / }).count(), 4);
      }
    }, `?rights=${rights}`);
  }
});

for (const host of ["browser", "vscode"] as const) {
  test(`a guided template opens only its guide over home, which closes completely and starts with its answer, in ${host}`, browserOnly, () => withPanel(async (page) => {
    const templates = page.getByRole("button", { name: "Templates", exact: true });
    const dialog = page.getByRole("dialog");
    const apply = dialog.getByRole("button", { name: "Apply topic", exact: true });
    const openGuide = async () => {
      await chooseTemplate(page, "Set up Round with a guide");
      await apply.waitFor();
      assert.equal(await dialog.count(), 1, "The guide is the only dialog.");
      assert.equal(await dialog.getByRole("heading", { name: "Round with a guide", exact: true }).count(), 1);
      assert.equal(await dialog.locator("[data-tile]").count(), 0, "The guide dialog shows no start tile.");
    };
    const closed = async (way: string) => {
      await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
      await templates.waitFor();
      assert.equal(await page.locator('[role="dialog"], [data-slot="dialog-overlay"]').count(), 0, `${way} leaves no dialog in the page.`);
      assert.equal(await templates.isEnabled(), true, `${way} leaves Start as it was.`);
      assert.equal(await page.locator("[data-startup]").count(), 0);
      assert.deepEqual(await starts(page), [], `${way} creates no run.`);
      assert.equal(await activeRun(page), undefined);
    };
    await openGuide();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await closed("The X");
    await openGuide();
    await page.keyboard.press("Escape");
    await closed("Escape");
    await openGuide();
    await dialog.getByRole("button", { name: "Cancel guide", exact: true }).click();
    await closed("Cancel");

    await page.evaluate(() => { window.runStartFixture.startError = "The template is busy."; });
    await openGuide();
    await apply.click();
    await dialog.getByRole("alert").filter({ hasText: "The run could not be started: The template is busy." }).waitFor();
    assert.equal(await apply.isVisible(), true, "A refused start keeps the guide open with its reason.");
    assert.equal(await activeRun(page), undefined);

    await page.evaluate(() => { window.runStartFixture.startError = undefined; window.runStartFixture.holdStart = true; });
    await apply.click();
    await page.waitForFunction(() => window.runStartFixture.starts.length === 2);
    const progress = dialog.locator('[data-startup="working"]');
    await progress.waitFor();
    assert.equal(await progress.locator("strong").textContent(), "Starting run");
    assert.equal(await progress.getByRole("progressbar").count(), 1, "The dialog shows the start in place.");
    assert.equal(await apply.isVisible(), false, "The guide waits behind the progress, so it cannot answer twice.");
    assert.equal(await dialog.locator("[data-tile]").count(), 0);
    const [, started] = await starts(page);
    assert.deepEqual({ entry: started!.entry, parameters: started!.parameters }, { entry: "start.guided", parameters: { topic: "Night bus" } }, "The guide supplies the parameters.");
    await page.evaluate((runId) => window.runStartFixture.releaseStart(runId), started!.runId);
    await page.waitForFunction((runId) => window.runStartFixture.activeRun() === runId, started!.runId);
    await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
    assert.equal(await page.getByRole("dialog").count(), 0, "The started run opens without a dialog.");
  }, host === "browser" ? "?host=browser" : ""));
}

test("host navigation switches Start and Runs within the selected server and selectRun null returns to Start", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => window.runStartFixture.command({ type: "showPage", page: "runs" }));
  await page.getByRole("tablist", { name: "Run views", exact: true }).waitFor();
  await page.getByRole("list", { name: "Runs", exact: true }).getByRole("button", { name: /Existing run/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Only / }).count(), 0);
  await page.evaluate(() => window.runStartFixture.command({ type: "showPage", page: "start", notice: "The run is no longer shared." }));
  await page.getByRole("status").filter({ hasText: "The run is no longer shared." }).waitFor();
  await page.evaluate(() => {
    window.runStartFixture.views.add("existing");
    window.runStartFixture.command({ type: "selectRun", runId: "existing" });
  });
  await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
  await page.evaluate(() => window.runStartFixture.command({ type: "selectRun", runId: null }));
  await page.getByRole("button", { name: "Templates", exact: true }).waitFor();
  assert.equal(await activeRun(page), undefined);
  assert.equal(await page.getByText("The run is no longer shared.", { exact: true }).count(), 0, "Selecting the home page clears the old notice.");
}));

test("a preset start option the server refuses keeps a new run from starting and names the cause in VS Code", browserOnly, () => withPanel(async (page) => {
  const refusal = page.getByRole("alert").filter({ hasText: "The run cannot start as prepared: The workstation Notebook is not connected." });
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun", startOptions: { "start.machine": { client: "notebook" } } }));
  await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
  await page.evaluate(() => {
    window.runStartFixture.chat({ kind: "status", running: false });
    window.runStartFixture.chat({ kind: "replay-end", conversationId: null });
  });
  await refusal.waitFor();
  const input = page.locator("textarea");
  await input.fill("Please get started");
  assert.equal(await page.getByRole("button", { name: "Send", exact: true }).isEnabled(), false, "The free run does not start with the default instead.");
  await input.press("Enter");
  await pause(page);
  assert.equal((await page.evaluate(() => window.runStartFixture.calls)).includes("ragents.chat.send"), false);

  await page.evaluate(() => {
    window.runStartFixture.command({ type: "selectRun", runId: null });
    window.runStartFixture.command({ type: "newRun", entryId: "start.guided", startOptions: { "start.machine": { client: "notebook" } } });
  });
  await refusal.waitFor();
  await pause(page);
  assert.equal(await page.getByRole("button", { name: "Apply topic" }).count(), 0, "The guide does not open with a refused preset.");
  assert.equal(await page.getByRole("dialog").locator("[data-tile]").count(), 0, "The dialog offers no template instead.");
  assert.deepEqual(await starts(page), []);

  await page.evaluate(() => {
    window.runStartFixture.command({ type: "selectRun", runId: null });
    window.runStartFixture.command({ type: "newRun", entryId: "start.parameters", startOptions: { "start.machine": { client: "notebook" } } });
  });
  await refusal.waitFor();
  await pause(page);
  assert.equal(await page.getByRole("form", { name: "Parameters" }).count(), 0, "The parameter form does not open with a refused preset.");
  assert.deepEqual(await starts(page), []);
}, "?preset"));

test("a template with a guide asks first in VS Code, like in the web app, and starts with its answer", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.guided" }));
  await page.getByRole("button", { name: "Apply topic" }).click();
  await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
  const [guided] = await starts(page);
  assert.deepEqual({ entry: guided!.entry, parameters: guided!.parameters }, { entry: "start.guided", parameters: { topic: "Night bus" } }, "The guide supplies the parameters.");
  await page.evaluate((runId) => { window.runStartFixture.views.add(runId); window.runStartFixture.runChanged(runId); }, guided!.runId);
  await page.waitForFunction((runId) => window.runStartFixture.activeRun() === runId, guided!.runId);
  const notifications = await page.evaluate(() => window.runStartFixture.notifications);
  assert.ok(notifications.some((message) => message.type === "runChanged" && message.runId === guided!.runId), "The extension learns the new run.");
}));

test("in the browser a template on home shows the start progress at once", browserOnly, async () => {
  const url = await (fixtureUrl ??= buildFixture());
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 820 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${url}?host=browser`);
    await page.evaluate(() => { window.runStartFixture.holdStart = true; });
    await chooseTemplate(page, "Start Setup template");
    await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
    const notice = page.locator("[data-startup]");
    assert.equal(await notice.locator("strong").textContent(), "Starting run");
    assert.equal(await notice.locator("p").textContent(), "Starting the template.");
    assert.equal(await notice.locator("[role=progressbar]").count(), 1, "The start shows progress while the server accepts it.");
    await page.evaluate(() => window.runStartFixture.releaseStart());
    await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("a second template chosen while the first still starts is started and shown, the first one no longer counts", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => {
    window.runStartFixture.holdStart = true;
    window.runStartFixture.command({ type: "newRun", entryId: "start.script" });
  });
  await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.other" }));
  await page.waitForFunction(() => window.runStartFixture.starts.length === 2);
  const [first, second] = await starts(page);
  assert.equal(second!.entry, "start.other");
  assert.equal(await page.getByRole("region", { name: "Run title bar" }).getByRole("heading").textContent(), "Second template");
  await page.evaluate((runId) => window.runStartFixture.releaseStart(runId), first!.runId);
  await pause(page);
  assert.equal(await activeRun(page), undefined, "The superseded launch does not open its run.");
  await page.evaluate((runId) => window.runStartFixture.releaseStart(runId), second!.runId);
  await page.waitForFunction((runId) => window.runStartFixture.activeRun() === runId, second!.runId);
}));

test("a free run chosen while a template still starts stays in the panel", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => {
    window.runStartFixture.holdStart = true;
    window.runStartFixture.command({ type: "newRun", entryId: "start.script" });
  });
  await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun" }));
  await page.waitForFunction(() => window.runStartFixture.activeRun() !== undefined);
  const free = await activeRun(page);
  await page.evaluate(() => window.runStartFixture.releaseStart());
  await pause(page);
  assert.equal(await activeRun(page), free, "A launch that finishes later does not pull the panel away.");
}));

test("the run script button lists the run scripts of the open run as start items and starts one inside it", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => { window.runStartFixture.views.add("existing"); window.runStartFixture.command({ type: "selectRun", runId: "existing" }); });
  await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
  const button = page.getByRole("button", { name: "Run script", exact: true });
  const list = page.getByRole("list", { name: "Run scripts" });
  const script = (title: string) => list.getByRole("button").filter({ has: page.getByText(title, { exact: true }) });
  await button.click();
  await script("Review").waitFor();
  assert.deepEqual(await list.getByRole("button").evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-script"))), ["Review", "Strict review", "Parameter review", "Setup template"],
    "Available scripts come first, unavailable ones after them, each in their listed order.");
  const dialog = page.getByRole("dialog", { name: "Run script", exact: true });
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  const frame = await page.locator("header").filter({ has: button }).boundingBox();
  const panel = await dialog.boundingBox();
  assert.ok(frame && panel);
  assert.ok(Math.abs(panel.x + panel.width - (frame.x + frame.width - 8)) < 1, "The pop-out ends at the frame's right edge minus the gutter.");
  assert.ok(Math.abs(panel.width - Math.min(800, frame.width - 16)) < 1, "The pop-out uses the available width up to 800 pixels.");
  const [first, second] = await Promise.all([script("Review").boundingBox(), script("Strict review").boundingBox()]);
  assert.ok(first && second && Math.abs(first.y - second.y) < 1 && second.x > first.x, "A pop-out wider than 480 pixels shows two columns.");
  assert.equal(await script("Setup template").isDisabled(), true, "A script that only starts a new run cannot be chosen.");
  assert.match(await script("Setup template").textContent() ?? "", /embeddable: true/);
  await page.evaluate(() => { window.runStartFixture.holdStart = true; });
  await script("Review").click();
  await page.waitForFunction(() => window.runStartFixture.scriptStarts.length === 1);
  assert.deepEqual(await page.evaluate(() => window.runStartFixture.scriptStarts), [{ runId: "existing", entry: "start.review", parameters: {} }]);
  assert.equal(await script("Review").getAttribute("aria-busy"), "true", "The clicked script shows that it is starting.");
  assert.equal(await script("Review").locator('[data-slot="start-action"]').textContent(), "Starting ...");
  assert.equal(await script("Review").getAttribute("aria-label"), "Start Review");
  assert.equal(await script("Strict review").isDisabled(), true, "No second script starts meanwhile.");
  await page.evaluate(() => { window.runStartFixture.holdStart = false; window.runStartFixture.releaseStart("start.review"); });
  await list.waitFor({ state: "detached" });

  await button.click();
  await script("Strict review").click();
  await page.getByRole("alert").filter({ hasText: "fixes the start option demo.mode" }).waitFor();
  assert.equal(await list.isVisible(), true, "A refused start keeps the list open with its reason.");
}));

test("a script without declared parameters is asked for them first and then starts with none", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.script" }));
  await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
  const [started] = await starts(page);
  assert.deepEqual({ entry: started!.entry, parameters: started!.parameters }, { entry: "start.script", parameters: {} });
  const order = await page.evaluate(() => window.runStartFixture.calls);
  assert.ok(order.includes("ragents.runs.scriptParameters") && order.indexOf("ragents.runs.scriptParameters") < order.indexOf("ragents.chat.start"), "The declared parameters are asked before the start.");
  assert.equal(await page.getByRole("dialog").count(), 0, "A script without parameters opens no dialog.");
}));

for (const host of ["browser", "vscode"] as const) {
  test(`a script that declares parameters asks for them in the start dialog and starts with the submitted values in ${host}`, browserOnly, () => withPanel(async (page) => {
    const templates = page.getByRole("button", { name: "Templates", exact: true });
    const dialog = page.getByRole("dialog");
    const form = dialog.getByRole("form", { name: "Parameters" });
    const submit = form.getByRole("button", { name: "Start", exact: true });
    const topic = form.getByRole("textbox", { name: "Topic *", exact: true });
    await chooseTemplate(page, "Start Parameter template");
    await form.waitFor();
    assert.equal(await dialog.count(), 1, "The form is the only dialog.");
    assert.equal(await dialog.getByRole("heading", { name: "Parameter template", exact: true }).count(), 1);
    assert.deepEqual(await starts(page), [], "Nothing starts before the form is submitted.");
    assert.deepEqual(await form.locator("label").allTextContents(), ["Topic *", "rounds", "verbose", "model"], "A label is the title or the parameter name, required ones are marked.");
    assert.equal(await form.getByText("What the round talks about", { exact: true }).count(), 1, "The description stands with its field.");
    assert.deepEqual(await form.locator("datalist option").evaluateAll((options) => options.map((option) => option.getAttribute("value"))), ["demo/fast", "demo/deep"],
      "The model parameter offers the names of the run's model option.");
    assert.equal(await form.getByRole("combobox", { name: "model", exact: true }).getAttribute("list"), await form.locator("datalist").getAttribute("id"));
    await mkdir(join(tmpdir(), "ragents-browser-shots"), { recursive: true });
    await page.screenshot({ animations: "disabled", path: join(tmpdir(), "ragents-browser-shots", `start-parameters-${host}.png`) });

    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
    await templates.waitFor();
    assert.deepEqual(await starts(page), [], "Cancel creates no run.");
    assert.equal(await activeRun(page), undefined);

    await chooseTemplate(page, "Start Parameter template");
    await form.waitFor();
    await submit.click();
    await form.getByRole("alert").filter({ hasText: "This field is required." }).waitFor();
    assert.deepEqual(await starts(page), [], "A missing required value does not start.");
    await topic.fill("Night bus");
    await form.getByRole("spinbutton", { name: "rounds", exact: true }).fill("9");
    await submit.click();
    await form.getByRole("alert").filter({ hasText: "Maximum: 5." }).waitFor();
    assert.deepEqual(await starts(page), [], "A value out of range does not start.");
    await form.getByRole("spinbutton", { name: "rounds", exact: true }).fill("3");
    await form.getByRole("button", { name: "long", exact: true }).click();
    await form.getByRole("checkbox", { name: "verbose", exact: true }).click();
    await form.getByRole("combobox", { name: "model", exact: true }).fill("demo/deep");

    await page.evaluate(() => { window.runStartFixture.startError = "The parameters of the run script start.parameters are invalid: topic is too long."; });
    await submit.click();
    await dialog.getByRole("alert").filter({ hasText: "The run could not be started: The parameters of the run script start.parameters are invalid: topic is too long." }).waitFor();
    assert.equal(await topic.inputValue(), "Night bus", "A refused start keeps the form open with its values.");

    await page.evaluate(() => { window.runStartFixture.startError = undefined; window.runStartFixture.holdStart = true; });
    await submit.click();
    await page.waitForFunction(() => window.runStartFixture.starts.length === 2);
    const progress = dialog.locator('[data-startup="working"]');
    await progress.waitFor();
    assert.equal(await progress.locator("strong").textContent(), "Starting run");
    assert.equal(await form.isVisible(), false, "The form waits behind the progress, so it cannot submit twice.");
    const [, started] = await starts(page);
    assert.deepEqual({ entry: started!.entry, parameters: started!.parameters },
      { entry: "start.parameters", parameters: { topic: "Night bus", rounds: 3, mode: "long", verbose: true, model: "demo/deep" } },
      "Only filled values are sent, numbers as numbers and booleans as booleans.");
    await page.evaluate((runId) => window.runStartFixture.releaseStart(runId), started!.runId);
    await page.waitForFunction((runId) => window.runStartFixture.activeRun() === runId, started!.runId);
    await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
    assert.equal(await page.getByRole("dialog").count(), 0, "The started run opens without a dialog.");
  }, host === "browser" ? "?host=browser&models" : "?models"));
}

test("only the filled parameters are sent and a script keeps its other defaults", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => window.runStartFixture.command({ type: "newRun", entryId: "start.parameters" }));
  const form = page.getByRole("dialog").getByRole("form", { name: "Parameters" });
  await form.getByRole("textbox", { name: "Topic *", exact: true }).fill("  Night bus  ");
  assert.equal(await form.locator("datalist").count(), 0, "Without a model option the model parameter is a plain text field.");
  await form.getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForFunction(() => window.runStartFixture.starts.length === 1);
  const [started] = await starts(page);
  assert.deepEqual(started!.parameters, { topic: "Night bus" });
}));

test("a run script that declares parameters asks for them in the run script menu and starts with the submitted values", browserOnly, () => withPanel(async (page) => {
  await page.evaluate(() => { window.runStartFixture.views.add("existing"); window.runStartFixture.command({ type: "selectRun", runId: "existing" }); });
  await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
  const menu = page.getByRole("dialog", { name: "Run script", exact: true });
  const form = menu.getByRole("form", { name: "Parameters" });
  const submit = form.getByRole("button", { name: "Start", exact: true });
  const scriptStarts = () => page.evaluate(() => window.runStartFixture.scriptStarts);
  await page.getByRole("button", { name: "Run script", exact: true }).click();
  await menu.locator('button[data-script="Parameter review"]').click();
  await form.waitFor();
  assert.deepEqual(await scriptStarts(), [], "Choosing the script starts nothing yet.");
  assert.equal(await menu.getByRole("list", { name: "Run scripts" }).count(), 0, "The form takes the place of the list.");
  assert.equal(await menu.getByText("Reviews with parameters", { exact: true }).count(), 1);
  await mkdir(join(tmpdir(), "ragents-browser-shots"), { recursive: true });
  await page.screenshot({ animations: "disabled", path: join(tmpdir(), "ragents-browser-shots", "run-script-parameters.png") });
  await submit.click();
  await form.getByRole("alert").filter({ hasText: "This field is required." }).waitFor();
  assert.deepEqual(await scriptStarts(), []);

  await menu.getByRole("button", { name: "Cancel", exact: true }).click();
  await menu.getByRole("list", { name: "Run scripts" }).waitFor();
  assert.equal(await form.count(), 0, "Cancel returns to the list.");
  await menu.locator('button[data-script="Parameter review"]').click();
  await form.getByRole("textbox", { name: "Topic *", exact: true }).fill("Night bus");
  await form.getByRole("spinbutton", { name: "rounds", exact: true }).fill("2");

  await page.evaluate(() => { window.runStartFixture.startError = "rounds must be <= 5, got 9."; });
  await submit.click();
  await menu.getByRole("alert").filter({ hasText: "rounds must be <= 5, got 9." }).waitFor();
  assert.equal(await form.getByRole("textbox", { name: "Topic *", exact: true }).inputValue(), "Night bus", "A refused start keeps the form with its values.");

  await page.evaluate(() => { window.runStartFixture.startError = undefined; });
  await submit.click();
  await menu.waitFor({ state: "detached" });
  assert.deepEqual((await scriptStarts()).slice(1), [{ runId: "existing", entry: "start.parameters", parameters: { topic: "Night bus", rounds: 2 } }]);
}));

const settleDropdown = (page: Page) => page.evaluate(async () => {
  await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => undefined)));
});

const dropdownBounds = async (page: Page, panel: Locator, trigger: Locator) => {
  await settleDropdown(page);
  const header = await page.locator("header").filter({ has: trigger }).boundingBox();
  const bounds = await panel.boundingBox();
  assert.ok(header && bounds, "The header and dropdown are visible.");
  assert.ok(Math.abs(bounds.y - header.y - header.height - 8) < 1, "Every dropdown opens below the complete wrapping header.");
  const origin = await trigger.boundingBox();
  assert.ok(origin, "The trigger is visible.");
  if (origin.x + origin.width / 2 < header.x + header.width / 2) assert.ok(Math.abs(bounds.x - header.x - 8) < 1, "A dropdown of a trigger in the left half starts at the header gutter.");
  else assert.ok(Math.abs(bounds.x + bounds.width - header.x - header.width + 8) < 1, "A dropdown of a trigger in the right half ends at the header gutter.");
  assert.ok(Math.abs(bounds.width - Math.min(800, header.width - 16)) < 1, "Every dropdown shares the same responsive width.");
  assert.notEqual(await panel.getAttribute("aria-modal"), "true", "Header dropdowns keep the header available.");
  const style = await panel.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { corners: [computed.borderTopLeftRadius, computed.borderTopRightRadius, computed.borderBottomLeftRadius, computed.borderBottomRightRadius],
      padding: [computed.paddingTop, computed.paddingRight, computed.paddingBottom, computed.paddingLeft], related: (() => { const probe = document.createElement("div"); probe.style.padding = "calc(var(--spacing) * 2)"; document.body.append(probe); const value = getComputedStyle(probe).paddingTop; probe.remove(); return value; })(), overflow: element.scrollWidth > element.clientWidth };
  });
  assert.deepEqual(style.corners, Array(4).fill("4px"), "Header dropdowns use the default corner radius.");
  assert.deepEqual(style.padding, Array(4).fill(style.related), "Header dropdowns share their padding, one related step on every side.");
  assert.equal(style.overflow, false, "The panel never clips its content horizontally.");
  const dim = page.locator('[data-slot="popover-backdrop"]:visible');
  assert.equal(await dim.count(), 1, "One shared dimming surface belongs to the open dropdown.");
  assert.notEqual(await dim.evaluate((element) => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
  return bounds;
};

const settleHeader = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  for (let frame = 0; frame < 4; frame++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => undefined)));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
});

const headerGeometry = async (header: Locator) => {
  const geometry = await header.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const boxes = Array.from(element.querySelectorAll("button")).filter((button) => button.getClientRects().length > 0).map((button) => {
      const bounds = button.getBoundingClientRect();
      return { name: button.getAttribute("aria-label") ?? button.textContent, left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, center: bounds.top + bounds.height / 2 };
    });
    return { left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom, height: frame.height, boxes,
      documentWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth,
      overflow: element.scrollWidth > element.clientWidth || document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
  assert.equal(geometry.overflow, false, `Growing headers never scroll horizontally: ${JSON.stringify(geometry)}`);
  for (const box of geometry.boxes) {
    assert.ok(box.right > box.left && box.bottom > box.top, `The header control is visible: ${box.name}`);
    assert.ok(box.left >= geometry.left - 1 && box.right <= geometry.right + 1 && box.top >= geometry.top - 1 && box.bottom <= geometry.bottom + 1,
      `The header contains the complete control: ${JSON.stringify({ frame: geometry, box })}`);
  }
  for (let index = 0; index < geometry.boxes.length; index++) {
    const first = geometry.boxes[index]!;
    for (const second of geometry.boxes.slice(index + 1)) {
      const overlapWidth = Math.min(first.right, second.right) - Math.max(first.left, second.left);
      const overlapHeight = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
      assert.ok(overlapWidth < 1 || overlapHeight < 1, `Header controls never cover one another: ${JSON.stringify({ first, second, viewportWidth: geometry.viewportWidth })}`);
    }
  }
  return geometry;
};

const growingAppTitles = [
  "Notes",
  "Planning board for the sample workspace",
  "Implementation tasks and review results",
  "Document inspector with a descriptive label",
  "Actor workspace for the implementation team",
  "Verification results and open questions",
  "A detailed comparison of proposed changes and their consequences for the complete example workflow",
  "Release preparation and deployment checks",
  "Service monitor for the example application",
  "Additional actor view created during the run",
];

for (const host of ["browser", "vscode"] as const) {
  for (const width of [1800, 920, 420]) {
    test(`the growing run header packs apps across its full width and keeps controls stable at ${width}px in ${host}`, browserOnly, async () => {
      const url = await (fixtureUrl ??= buildFixture());
      const browser = await launchBrowser();
      try {
        const page = await browser.newPage({ viewport: { width, height: 1200 }, reducedMotion: "reduce" });
        page.setDefaultTimeout(8000);
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${url}?host=${host}&growing-header&rights=runs.read,runs.write,runs.create,runs.inspect,settings.read`);
        await page.locator('main[data-page="runs"]').waitFor();
        await page.evaluate(() => {
          window.runStartFixture.views.add("existing");
          window.runStartFixture.command({ type: "selectRun", runId: "existing" });
        });
        await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
        await page.evaluate(() => {
          window.runStartFixture.chat({ kind: "status", running: false });
          window.runStartFixture.chat({ kind: "replay-end", conversationId: null });
        });
        const header = page.locator("header");
        const windows = header.getByRole("group", { name: "Layout actions", exact: true });
        const notes = windows.getByRole("button", { name: "Notes", exact: true });
        await notes.waitFor();
        await header.getByRole("button", { name: "Settings", exact: true }).waitFor();
        const chat = await page.locator('section[data-view="chat"]').elementHandle();
        const originalNotes = await notes.elementHandle();
        assert.ok(chat && originalNotes, "The run and its initial app button are mounted.");
        const fixed = ["Home", "Global coordinator", "Actors", "Share", "Run script", "Stop run", "Settings"];
        const fixedBounds = async () => Promise.all(fixed.map(async (name) => {
          const bounds = await header.getByRole("button", { name, exact: true }).boundingBox();
          assert.ok(bounds, `The fixed header control is visible: ${name}`);
          return { name, ...bounds };
        }));
        const sameFixedBounds = (before: Awaited<ReturnType<typeof fixedBounds>>, after: Awaited<ReturnType<typeof fixedBounds>>) => {
          for (let index = 0; index < before.length; index++) {
            const expected = before[index]!;
            const current = after[index]!;
            assert.ok(Math.abs(current.x - expected.x) < 1 && Math.abs(current.y - expected.y) < 1 && Math.abs(current.width - expected.width) < 1,
              `Removing the extra apps returns ${expected.name} to its place: ${JSON.stringify({ expected, current })}`);
          }
        };
        // Labels may give way or return when apps come and go, so growth only keeps every fixed control on its row.
        const sameFixedRows = (before: Awaited<ReturnType<typeof fixedBounds>>, after: Awaited<ReturnType<typeof fixedBounds>>) => {
          for (let index = 0; index < before.length; index++) {
            assert.ok(Math.abs(after[index]!.y - before[index]!.y) < 1, `App growth keeps ${before[index]!.name} on its row: ${JSON.stringify({ before: before[index], after: after[index] })}`);
          }
        };
        const setApps = async (titles: readonly string[]) => {
          await page.evaluate((labels) => {
            window.runStartFixture.elements = labels.map((title, index) => ({ id: index === 0 ? "notes" : `view-${index}`, title }));
            window.runStartFixture.runChanged("existing");
          }, titles);
          await windows.getByRole("button", { name: titles[titles.length - 1]!, exact: true }).waitFor();
          await page.waitForFunction((count) => document.querySelector('header [aria-label="Layout actions"]')?.querySelectorAll("button").length === count,
            titles.length + (host === "browser" ? 3 : 0));
          await settleHeader(page);
        };
        await settleHeader(page);
        const initial = await headerGeometry(header);
        const initialFixed = await fixedBounds();
        if (width >= 920) {
          const centers = initialFixed.map((box) => box.y + box.height / 2);
          assert.ok(Math.max(...centers) - Math.min(...centers) < 2,
            "The run title shrinks before fixed controls wrap to another row.");
        }
        if (width === 1800) {
          assert.ok(Math.max(...initial.boxes.map((box) => box.center)) - Math.min(...initial.boxes.map((box) => box.center)) < 2,
            "A small app list uses one header row in either host.");
        }
        const shots = join(tmpdir(), "ragents-browser-shots");
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: join(shots, `header-compact-${width}-${host}.png`) });
        await notes.focus();
        await setApps(growingAppTitles);
        const grown = await headerGeometry(header);
        sameFixedRows(initialFixed, await fixedBounds());
        assert.ok(grown.height > initial.height, "Additional app and actor views add header rows only when they need room.");
        assert.equal(await notes.evaluate((element, original) => element === original && element === document.activeElement, originalNotes), true,
          "Adding app views preserves the existing button and its keyboard focus.");
        const title = header.getByRole("button", { name: /^A long run title/ });
        assert.equal(await title.locator("strong").evaluate((element) => element.scrollWidth > element.clientWidth), true,
          "Long run titles truncate while their complete label remains available.");
        const longAppTitle = growingAppTitles[6]!;
        const longApp = windows.getByRole("button", { name: longAppTitle, exact: true });
        assert.equal(await longApp.getByText(longAppTitle, { exact: true }).evaluate((element) => element.scrollWidth > element.clientWidth), true,
          "A long app label truncates instead of taking most of the wide header.");
        assert.equal(await longApp.getAttribute("aria-label"), longAppTitle, "The complete app label remains its accessible name.");
        assert.equal(await longApp.getAttribute("title"), null, "The app label has no native tooltip.");
        await page.screenshot({ path: join(shots, `header-growing-${width}-${host}.png`) });

        for (const nextWidth of width === 1800 ? [800, 920, 420, 320, 1800] : [320, 1800, width]) {
          await page.setViewportSize({ width: nextWidth, height: 1200 });
          await settleHeader(page);
          const resized = await headerGeometry(header);
          if (nextWidth >= 800) {
            const centers = (await fixedBounds()).map((box) => box.y + box.height / 2);
            assert.ok(Math.max(...centers) - Math.min(...centers) < 2,
              "Resizing a desktop header keeps fixed controls on one row.");
          }
          assert.equal(await notes.evaluate((element, original) => element === original && element === document.activeElement, originalNotes), true,
            "Resizing retains the same focused app button.");
          assert.equal(await page.locator('section[data-view="chat"]').evaluate((element, original) => element === original, chat), true,
            "Header growth and resizing keep the run mounted.");
          if (nextWidth === 1800) {
            const fixedBottom = Math.max(...(await fixedBounds()).map((bounds) => bounds.y + bounds.height));
            const later = await windows.getByRole("button").evaluateAll((buttons, bottom) => buttons.map((button) => {
              const bounds = button.getBoundingClientRect();
              return { left: bounds.left, right: bounds.right, top: bounds.top };
            }).filter((bounds) => bounds.top >= bottom - 1), fixedBottom);
            assert.ok(later.length > 0, "The growing list continues below the fixed controls.");
            assert.ok(Math.min(...later.map((bounds) => bounds.left)) <= resized.left + 9,
              "Continuation rows start at the header's left gutter, including the leading controls' width.");
            const trailing = await header.getByRole("button", { name: "Actors", exact: true }).boundingBox();
            assert.ok(trailing && Math.max(...later.map((bounds) => bounds.right)) > trailing.x,
              "Continuation rows also use the width underneath the trailing controls.");
          }
        }

        const grownAtOriginalWidth = await headerGeometry(header);
        sameFixedRows(initialFixed, await fixedBounds());
        await setApps(["Notes"]);
        const shrunk = await headerGeometry(header);
        assert.ok(shrunk.height < grownAtOriginalWidth.height, "Removing app views gives the workspace its vertical space back.");
        assert.ok(Math.abs(shrunk.height - initial.height) < 1, "Shrinking restores the original compact header height.");
        sameFixedBounds(initialFixed, await fixedBounds());
        assert.equal(await notes.evaluate((element, original) => element === original && element === document.activeElement, originalNotes), true,
          "Removing other app views preserves the focused surviving button.");
        assert.deepEqual(errors, []);
      } finally { await browser.close(); }
    });
  }
}

for (const host of ["browser", "vscode"] as const) {
  test(`the run header gives up labels in order before it wraps and never covers a control in ${host}`, browserOnly, async () => {
    const url = await (fixtureUrl ??= buildFixture());
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1800, height: 900 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(8000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${url}?host=${host}&documents&coordinator&dropdowns&attention&additions&rights=runs.read,runs.write,runs.create,runs.inspect,settings.read`);
      await page.locator('main[data-page="runs"]').waitFor();
      await page.evaluate(() => {
        window.runStartFixture.views.add("existing");
        window.runStartFixture.command({ type: "selectRun", runId: "existing" });
      });
      await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
      const header = page.locator("header");
      const button = (name: string) => header.getByRole("button", { name, exact: true });
      const title = button("Existing run");
      const attention = title.getByRole("status").filter({ hasText: "@coordinator asks" });
      await attention.waitFor();
      await button("Share").waitFor();
      const labels = () => header.evaluate((element) => {
        const all = [...element.querySelectorAll<HTMLElement>("[data-header-label]")];
        const actions = all.filter((label) => label.dataset.headerLabel === "actions");
        const ordered = ["pages", "environment", "status"].flatMap((step) => all.filter((label) => label.dataset.headerLabel === step));
        return { icons: actions.filter((label) => label.hasAttribute("data-collapsed") && label.getBoundingClientRect().width <= 1).map((label) => label.textContent),
          names: ordered.map((label) => label.textContent ?? ""), collapsed: ordered.map((label) => label.hasAttribute("data-collapsed")),
          shown: ordered.map((label) => label.getBoundingClientRect().width > 1), wrap: element.hasAttribute("data-wrap") };
      });
      const fixed = ["Home", "Runs", "Documents", "Global coordinator", "Existing run", "Share", "Run script", "Settings"];
      await settleHeader(page);
      const wide = await labels();
      assert.deepEqual(wide.names, ["Runs", "Documents", "Global coordinator", "local", "@coordinator asks"]);
      assert.deepEqual(wide.icons, [...(host === "browser" ? ["Empty space"] : []), "Show app...", "Share", "Run script"]);
      const pageIcons = [true, true, true, false, false];
      assert.deepEqual(wide.collapsed, host === "vscode" ? pageIcons : pageIcons.map(() => false), "VS Code shows the pages as icons at every width");
      assert.ok(!wide.wrap);
      assert.equal((await header.boundingBox())?.height, 32);
      for (const name of fixed) {
        const size = await button(name).boundingBox();
        assert.ok(size && size.height === 24 && size.width >= 24, name);
      }
      const counts = new Set<number>();
      for (let width = 1800; width >= 320; width -= 40) {
        await page.setViewportSize({ width, height: 900 });
        await settleHeader(page);
        const current = await labels();
        assert.deepEqual(current.icons, wide.icons);
        const count = current.collapsed.filter(Boolean).length;
        counts.add(current.wrap ? -1 : count);
        assert.ok(count >= 3 || host === "browser" && width >= 1200, `Pages are only icons in VS Code and in a narrow browser, ${width}px.`);
        assert.deepEqual(current.collapsed, current.names.map((_, index) => index < count), `Labels give way in their fixed order at ${width}px: ${JSON.stringify(current)}`);
        assert.deepEqual(current.shown, current.collapsed.map((collapsed) => !collapsed), `A collapsed label leaves only its icon at ${width}px.`);
        assert.ok(!current.wrap || count === current.names.length, `The header wraps only with every label collapsed at ${width}px.`);
        const geometry = await headerGeometry(header);
        const badge = await attention.boundingBox();
        const trigger = await title.boundingBox();
        assert.ok(badge && trigger && badge.width > 0 && badge.x >= trigger.x - 0.5 && badge.x + badge.width <= trigger.x + trigger.width + 0.5,
          `The attention badge stays whole inside the run title at ${width}px: ${JSON.stringify({ badge, trigger })}`);
        for (const box of geometry.boxes.filter((entry) => entry.name !== "Existing run")) {
          const overlap = Math.min(box.right, badge.x + badge.width) - Math.max(box.left, badge.x);
          const vertical = Math.min(box.bottom, badge.y + badge.height) - Math.max(box.top, badge.y);
          assert.ok(overlap < 1 || vertical < 1, `The attention badge never covers ${box.name} at ${width}px.`);
        }
        if (!current.wrap) {
          const centers = await Promise.all(fixed.map(async (name) => {
            const bounds = await button(name).boundingBox();
            assert.ok(bounds, `${name} is visible at ${width}px.`);
            return bounds.y + bounds.height / 2;
          }));
          assert.ok(Math.max(...centers) - Math.min(...centers) < 2, `Until the header wraps, its controls share one row at ${width}px.`);
        }
      }
      assert.ok(counts.has(host === "vscode" ? 3 : 0) && counts.has(-1) && counts.size >= 3, `The sweep passes from the widest header through partial collapse to a wrapped header: ${[...counts].join(" ")}`);
      await page.setViewportSize({ width: 800, height: 900 });
      await settleHeader(page);
      const narrow = await labels();
      assert.ok(narrow.icons.includes("Share"));
      const share = await button("Share").boundingBox();
      const settings = await button("Settings").boundingBox();
      assert.ok(share && settings && Math.abs(share.width - settings.width) < 1, "A collapsed item is as wide as an icon button.");
      await button("Share").hover();
      assert.equal(await page.getByRole("tooltip").count(), 0);
      assert.equal(await header.locator("[title]").count(), 0, "The header sets no native tooltips.");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

for (const { host, width } of [{ host: "browser", width: 1400 }, { host: "vscode", width: 1400 }, { host: "browser", width: 420 }, { host: "vscode", width: 420 }, { host: "vscode", width: 360 }, { host: "vscode", width: 320 }]) {
  test(`run details, scripts, and sharing use the same header dropdown at ${width}px in ${host}`, browserOnly, async () => {
    const url = await (fixtureUrl ??= buildFixture());
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(8000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${url}?host=${host}&dropdowns`);
      await page.locator('main[data-page="runs"]').waitFor();
      await page.evaluate(() => {
        window.runStartFixture.views.add("existing");
        window.runStartFixture.command({ type: "selectRun", runId: "existing" });
      });
      await page.waitForFunction(() => window.runStartFixture.activeRun() === "existing");
      await page.evaluate(() => {
        window.runStartFixture.chat({ kind: "status", running: false });
        window.runStartFixture.chat({ kind: "replay-end", conversationId: null });
      });
      const shots = join(tmpdir(), "ragents-browser-shots");
      await mkdir(shots, { recursive: true });
      const shoot = async (name: string) => {
        await settleDropdown(page);
        await page.screenshot({ path: join(shots, `header-${name}-${width}${host === "vscode" ? "-vscode" : ""}.png`) });
      };
      const title = page.getByRole("button", { name: "Existing run", exact: true });
      const headerControls = page.locator("header").getByRole("button");
      const bounds = await headerControls.evaluateAll((buttons) => buttons.map((button) => {
        const bounds = button.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, center: bounds.y + bounds.height / 2 };
      }));
      assert.ok(bounds.every((box) => box.left >= 0 && box.right <= width), "Header controls stay within the panel.");
      if (width === 1400) {
        assert.ok(Math.max(...bounds.map((box) => box.center)) - Math.min(...bounds.map((box) => box.center)) < 2,
          "Global, run, and action controls share one row when space permits in either host.");
      }
      const details = page.getByRole("dialog", { name: "Run details", exact: true });
      await title.click();
      const texts = await page.evaluate(() => Object.values(window.runStartFixture.metadataTexts));
      for (const text of [...texts, "Careful review", "Contributed details action"]) {
        const cell = details.getByText(text, { exact: true });
        await cell.waitFor();
        assert.equal(await cell.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight), true,
          `The whole contribution stays readable: ${text}`);
      }
      const detailBounds = await dropdownBounds(page, details, title);
      const metadataRows = await Promise.all(texts.map((text) => details.getByText(text, { exact: true }).evaluate((element) => {
        const row = element.closest('[data-slot="detail-row"]')!;
        const label = row.querySelector("dt")!;
        const bounds = row.getBoundingClientRect();
        const valueBounds = element.getBoundingClientRect();
        const labelBounds = label.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom, label: label.textContent, labelRight: labelBounds.right,
          valueLeft: valueBounds.left, wrapping: getComputedStyle(element).whiteSpace };
      })));
      assert.deepEqual(metadataRows.map((row) => row.label), ["workspace", "source", "notes"]);
      assert.ok(metadataRows.every((row, index) => index === 0 || row.top >= metadataRows[index - 1]!.bottom - 1),
        "Metadata remains sequential labelled rows without overlap at every width.");
      assert.ok(metadataRows.every((row) => row.valueLeft >= row.labelRight && row.wrapping === "normal"),
        "Each full value wraps beside its label.");
      const footer = details.locator('footer[data-slot="run-details-footer"]');
      await footer.getByRole("button", { name: "Contributed details action", exact: true }).waitFor();
      const sheetBounds = await details.locator('[data-slot="run-details-sheet"]').boundingBox();
      const footerBounds = await footer.boundingBox();
      assert.ok(sheetBounds && footerBounds && footerBounds.y >= sheetBounds.y + sheetBounds.height - 1,
        "Contributed actions follow the details sheet in its footer.");
      assert.equal(await details.locator("[title]").count(), 0, "The details sheet has no native tooltips.");
      assert.equal(await details.evaluate((element) => element.contains(document.activeElement)), true, "Opening details moves focus into the panel.");
      assert.equal(await title.getAttribute("aria-controls"), await details.getAttribute("id"));
      await shoot("run-details");
      await page.keyboard.press("Escape");
      await details.waitFor({ state: "detached" });
      assert.equal(await title.evaluate((element) => element === document.activeElement), true, "Escape restores title focus.");
      assert.equal(await title.getAttribute("aria-expanded"), "false");
      await title.click();
      await details.waitFor();
      await title.click();
      await details.waitFor({ state: "detached" });

      const scriptButton = page.getByRole("button", { name: "Run script", exact: true });
      const scripts = page.getByRole("dialog", { name: "Run script", exact: true });
      await scriptButton.click();
      await scripts.getByRole("list", { name: "Run scripts" }).waitFor();
      const scriptBounds = await dropdownBounds(page, scripts, scriptButton);
      assert.deepEqual({ y: scriptBounds.y, width: scriptBounds.width }, { y: detailBounds.y, width: detailBounds.width });
      const review = await scripts.locator('button[data-script="Review"]').boundingBox();
      const strict = await scripts.locator('button[data-script="Strict review"]').boundingBox();
      assert.ok(review && strict);
      assert.ok(strict.y >= review.y + review.height + 20, "Script entries stay separate in one column.");
      await shoot("run-script");
      await page.keyboard.press("Escape");
      await scripts.waitFor({ state: "detached" });
      assert.equal(await scriptButton.evaluate((element) => element === document.activeElement), true, "Scripts restore trigger focus.");

      const shareButton = page.getByRole("button", { name: "Share", exact: true });
      const share = page.getByRole("dialog", { name: "Share run", exact: true });
      await page.evaluate(() => { window.runStartFixture.holdSharing = true; });
      await shareButton.click();
      await share.getByRole("status").filter({ hasText: "Loading ..." }).waitFor();
      const shareBounds = await dropdownBounds(page, share, shareButton);
      assert.deepEqual({ y: shareBounds.y, width: shareBounds.width }, { y: detailBounds.y, width: detailBounds.width });
      await page.evaluate(() => { window.runStartFixture.holdSharing = false; window.runStartFixture.releaseSharing(); });
      await share.getByRole("list", { name: "Shared with", exact: true }).waitFor();
      assert.equal(await share.getByRole("button", { name: /^(Save|Cancel)$/ }).count(), 0, "Access changes need no confirmation.");
      const access = (user: string, value: string) => share.getByRole("group", { name: `Access for ${user}`, exact: true }).getByRole("button", { name: value, exact: true });
      const choose = (user: string, value: string) => access(user, value).click();
      const selected = (user: string, value: string) => access(user, value).and(share.locator('[aria-pressed="true"]')).waitFor();
      assert.deepEqual(await share.getByRole("group", { name: "Access for Everyone", exact: true }).getByRole("button").allTextContents(), ["Off", "View", "Operate"]);
      assert.equal(await access("Everyone", "View").getAttribute("aria-description"), "Sees the run");
      assert.equal(await access("Everyone", "Operate").getAttribute("aria-description"), "Also works in it, within the user's own permissions");
      await page.evaluate(() => { window.runStartFixture.holdSharing = true; });
      await choose("Everyone", "View");
      await share.locator('[aria-busy="true"]').waitFor();
      assert.deepEqual(await page.evaluate(() => window.runStartFixture.shares), [{ everyone: "read", users: [{ userId: "bob", access: "read" }] }], "A choice immediately saves the whole sharing.");
      assert.equal(await share.getByRole("group").getByRole("button", { disabled: false }).count(), 0, "Every row waits for the pending save.");
      await page.evaluate(() => { window.runStartFixture.holdSharing = false; window.runStartFixture.releaseSharing(); });
      await selected("Everyone", "View");
      assert.equal(await share.isVisible(), true, "A successful save keeps sharing open.");
      await choose("Bob", "Operate");
      await selected("Bob", "Operate");
      await page.evaluate(() => { window.runStartFixture.holdSharing = true; window.runStartFixture.sharingError = "Sharing could not be saved."; });
      await choose("Carol", "View");
      await share.locator('[aria-busy="true"]').waitFor();
      assert.equal(await access("Carol", "Off").isDisabled(), true);
      await page.evaluate(() => { window.runStartFixture.holdSharing = false; window.runStartFixture.releaseSharing(); });
      await share.getByRole("alert").filter({ hasText: "Sharing could not be saved." }).waitFor();
      assert.equal(await access("Carol", "Off").getAttribute("aria-pressed"), "true", "A refused choice restores the saved access.");
      assert.equal(await access("Bob", "Operate").getAttribute("aria-pressed"), "true", "A refusal keeps other successful changes.");
      await page.evaluate(() => { window.runStartFixture.sharingError = undefined; });
      await choose("Carol", "View");
      await selected("Carol", "View");
      assert.equal(await share.getByRole("alert").count(), 0, "A successful retry clears the refusal.");
      const first = { everyone: "read", users: [{ userId: "bob", access: "read" }] };
      const second = { everyone: "read", users: [{ userId: "bob", access: "write" }] };
      const third = { everyone: "read", users: [{ userId: "bob", access: "write" }, { userId: "carol", access: "read" }] };
      assert.deepEqual(await page.evaluate(() => window.runStartFixture.shares), [first, second, third, third], "Each choice includes the last successful sharing.");
      const rows = await share.getByRole("list", { name: "Shared with", exact: true }).getByRole("listitem").evaluateAll((items) => items.map((item) => {
        const name = item.querySelector("span")!.getBoundingClientRect();
        const group = item.querySelector('[role="group"]')!;
        const control = group.getBoundingClientRect();
        return { left: Math.round(control.left), sameRow: Math.abs(name.top + name.height / 2 - control.top - control.height / 2) < 1,
          controlRows: new Set([...group.querySelectorAll("button")].map((button) => Math.round(button.getBoundingClientRect().top))).size };
      }));
      assert.equal(new Set(rows.map((row) => row.left)).size, 1, "All access controls share one column.");
      assert.ok(rows.every((row) => row.sameRow && row.controlRows === 1), "Names and complete segmented controls stay on one row.");
      await shoot("share");
      await page.keyboard.press("Escape");
      await share.waitFor({ state: "detached" });
      assert.equal(await shareButton.evaluate((element) => element === document.activeElement), true, "Escape restores the Share button's focus.");

      for (const [trigger, panel] of [[title, details], [scriptButton, scripts], [shareButton, share]]) {
        await trigger!.click();
        await panel!.waitFor();
        await settleDropdown(page);
        await page.mouse.click(2, 898);
        await panel!.waitFor({ state: "detached" });
        assert.equal(await trigger!.evaluate((element) => element === document.activeElement), true, "Outside closing restores the same trigger.");
      }
      assert.deepEqual(await page.evaluate(() => window.runStartFixture.shares), [first, second, third, third], "Dismissals send no further sharing changes.");
      await shareButton.click();
      await access("Bob", "Operate").waitFor();
      await page.evaluate(() => { window.runStartFixture.holdSharing = true; });
      await choose("Bob", "Off");
      await share.locator('[aria-busy="true"]').waitFor();
      await page.keyboard.press("Escape");
      await share.waitFor({ state: "detached" });
      await page.evaluate(() => { window.runStartFixture.holdSharing = false; window.runStartFixture.releaseSharing(); });
      await page.waitForFunction(() => window.runStartFixture.sharing.sharing.users.every((user) => user.userId !== "bob"));
      assert.equal(await share.count(), 0, "Finishing a pending save cannot reopen a dismissed dropdown.");
      await title.click();
      await details.waitFor();
      await scriptButton.click();
      await details.waitFor({ state: "detached" });
      await scripts.waitFor();
      await shareButton.click();
      await scripts.waitFor({ state: "detached" });
      await share.waitFor();
      await page.keyboard.press("Escape");
      await share.waitFor({ state: "detached" });
      if (host === "browser" && width === 1400) {
        await page.evaluate(() => { window.runStartFixture.sharingError = "Sharing could not be loaded."; });
        await shareButton.click();
        await share.getByRole("alert").filter({ hasText: "Sharing could not be loaded." }).waitFor();
        assert.equal(await share.getByRole("list", { name: "Shared with", exact: true }).count(), 0);
        assert.equal(await share.getByRole("button", { name: "Cancel", exact: true }).count(), 0);
        await page.keyboard.press("Escape");
        await share.waitFor({ state: "detached" });
        assert.equal(await shareButton.evaluate((element) => element === document.activeElement), true);
        await page.evaluate(() => { window.runStartFixture.sharingError = undefined; });
        await shareButton.click();
        await share.getByRole("button", { name: "Close share run", exact: true }).click();
        await share.waitFor({ state: "detached" });
        assert.equal(await shareButton.evaluate((element) => element === document.activeElement), true);
        await title.click();
        await details.getByRole("button", { name: /Contributed details action/ }).focus();
        await page.keyboard.press("Tab");
        await details.waitFor({ state: "detached" });
        assert.equal(await page.locator("header").getByRole("button", { name: "Chat", exact: true }).evaluate((element) => element === document.activeElement), true,
          "Tabbing out closes the dropdown and preserves focus on the next header control.");
      }
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
