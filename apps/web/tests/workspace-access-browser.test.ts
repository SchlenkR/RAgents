import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { tailwindPlugin } from "./tailwind-plugin";
import type {} from "./workspace-access-fixture";

const browserOnly = { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 120_000 };

async function fixturePage(context: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "ragents-workspace-access-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  await build({ entryPoints: [fileURLToPath(new URL("workspace-access-fixture.tsx", import.meta.url))], bundle: true,
    platform: "browser", format: "iife", jsx: "automatic", outfile: join(directory, "fixture.js"),
    plugins: [tailwindPlugin([`${root}apps/web/src`, `${root}plugins/ragents.workspace/web`, `${root}plugins/ragents.orchestration/web`])], logLevel: "silent" });
  await writeFile(join(directory, "index.html"), '<!doctype html><html><head><link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  context.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 700, height: 700 } });
  page.setDefaultTimeout(8000);
  return { page, url: pathToFileURL(join(directory, "index.html")).href };
}

test("the access composer chooses both levels and full access uses the theme warning color", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url + "?workstation");
  const control = page.getByRole("combobox", { name: "Run access" });
  await control.waitFor();
  assert.match(await control.textContent() ?? "", /Strict/);
  await page.getByText("Reads follow the machine's blocked and allowed areas; writes stay in the run's writable folders and write grants. Secrets are removed from the environment. Commands are isolated by the workstation OS sandbox. Network access is unrestricted.", { exact: true }).waitFor();
  await control.click();
  await page.getByRole("option", { name: "Full access", exact: true }).click();
  await page.waitForFunction(() => window.workspaceAccessFixture.changes.length === 1);
  assert.deepEqual(await page.evaluate(() => window.workspaceAccessFixture.changes), ["full"]);
  assert.match(await control.textContent() ?? "", /Full access/);
  await page.getByText("File tools accept every path and commands inherit the workstation environment, including secrets. Local confirmation is required.", { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const element = document.querySelector('[aria-label="Run access"]')!;
    const probe = document.createElement("span");
    probe.style.color = "var(--warning)";
    element.append(probe);
    const matches = getComputedStyle(element).color === getComputedStyle(probe).color;
    probe.remove();
    return matches;
  });
  await control.click();
  await page.getByRole("option", { name: "Strict", exact: true }).click();
  await page.waitForFunction(() => window.workspaceAccessFixture.changes.length === 2);
  assert.deepEqual(await page.evaluate(() => window.workspaceAccessFixture.changes), ["full", "strict"]);
  assert.equal(await page.locator("[title]").count(), 0);
  assert.deepEqual(errors, []);
});

test("auto access is a choice only on a server that can check calls", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  const control = page.getByRole("combobox", { name: "Run access" });
  const labels = async () => {
    await control.click();
    const options = page.getByRole("option");
    await options.first().waitFor();
    return options.allTextContents();
  };
  await page.goto(url + "?workstation");
  assert.deepEqual(await labels(), ["Strict", "Full access"]);
  await page.goto(url + "?workstation&auto");
  assert.deepEqual(await labels(), ["Strict", "Auto", "Full access"]);
  await page.getByRole("option", { name: "Auto", exact: true }).click();
  await page.waitForFunction(() => window.workspaceAccessFixture.changes.length === 1);
  assert.deepEqual(await page.evaluate(() => window.workspaceAccessFixture.changes), ["auto"]);
  await page.getByText(/a check reads each command, MCP call and file access outside the working folder first/).waitFor();
  await page.goto(url + "?workstation&autoLevel");
  await labels();
  assert.equal(await page.getByRole("option", { name: "Auto", exact: true }).getAttribute("aria-disabled"), "true");
});

test("forced strict access hides the picker and its reason while a full run can return to strict", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  const control = page.getByRole("combobox", { name: "Run access" });
  for (const restriction of ["forced", "disabled"]) {
    await page.goto(url + "?" + restriction);
    await page.getByRole("combobox", { name: "Model" }).waitFor();
    assert.equal(await control.count(), 0);
    assert.doesNotMatch(await page.locator('[data-input="controls"]').innerHTML(), /requires strict access|requires administrator|PROCESS_SANDBOX/);
    assert.deepEqual(await page.evaluate(() => window.workspaceAccessFixture.changes), []);
  }
  await page.goto(url + "?disabled&full");
  await control.waitFor();
  assert.equal(await control.isDisabled(), false);
  await control.click();
  assert.equal(await page.getByRole("option", { name: "Full access", exact: true }).getAttribute("aria-disabled"), "true");
  await page.getByRole("option", { name: "Strict", exact: true }).click();
  await page.waitForFunction(() => window.workspaceAccessFixture.changes.length === 1);
  assert.deepEqual(await page.evaluate(() => window.workspaceAccessFixture.changes), ["strict"]);
  await control.waitFor({ state: "detached" });
  await page.goto(url + "?locked");
  await control.waitFor();
  assert.equal(await control.isDisabled(), true);
});

test("workstation command isolation limits appear above the input and in details", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  await page.goto(url + "?workstation&windows");
  const control = page.getByRole("combobox", { name: "Run access" });
  await control.waitFor();
  assert.match(await control.textContent() ?? "", /Strict/);
  const notice = "Commands are not isolated on this machine.";
  const warning = page.getByRole("status", { name: notice }).filter({ hasText: notice });
  await warning.waitFor();
  const bounds = await warning.boundingBox();
  const input = await page.getByRole("textbox").boundingBox();
  assert.ok(bounds && input && bounds.y + bounds.height <= input.y);
  await page.getByText("Reads follow the machine's blocked and allowed areas; writes stay in the run's writable folders and write grants. Secrets are removed from the environment. Commands are not isolated on this machine; the file rule applies to file tools only. Network access is unrestricted.", { exact: true }).waitFor();
  assert.equal(await page.locator("[title]").count(), 0);
  await page.goto(url + "?workstation&disconnected");
  await page.getByRole("status", { name: /Command isolation is unknown/ }).filter({ hasText: /until the workstation reconnects/ }).waitFor();
});

test("the full composer keeps its controls on one line at each panel width", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  await page.setViewportSize({ width: 1200, height: 700 });
  const bar = page.locator('[data-input="controls"]');
  const heights = new Set<number>();
  for (const query of ["forced", "full", "workstation&windows&failure"]) {
    await page.goto(url + "?" + query);
    await bar.getByRole("button", { name: /subagent working/ }).waitFor();
    assert.equal(await bar.getByRole("combobox").count(), query === "forced" ? 2 : 3);
    for (const width of [390, 480, 600, 1100]) {
      await page.locator("main").evaluate((element, width) => { element.style.width = width + "px"; }, width);
      const layout = await bar.evaluate((el) => {
        const row = el.getBoundingClientRect();
        const controls = [...el.querySelectorAll("button")].map((control) => control.getBoundingClientRect());
        return {
          height: row.height, overflow: el.scrollWidth - el.clientWidth,
          aligned: controls.every((box, index) => box.width > 0 && box.height > 0 && Math.abs(box.top + box.height / 2 - row.top - row.height / 2) <= 2
            && box.left >= row.left && box.right <= row.right && (!index || box.left >= controls[index - 1].right - 1)),
        };
      });
      heights.add(layout.height);
      assert.equal(layout.overflow, 0, `${query} at ${width}px`);
      assert.ok(layout.aligned, `${query} at ${width}px`);
    }
  }
  assert.equal(heights.size, 1);
});

test("a panel too narrow for one line moves controls to a second one and keeps the send or stop button inside", browserOnly, async (context) => {
  const { page, url } = await fixturePage(context);
  const bar = page.locator('[data-input="controls"]');
  await page.goto(url + "?workstation&windows&failure");
  await bar.getByRole("button", { name: /subagent working/ }).waitFor();
  for (const width of [240, 280, 320, 350]) {
    await page.locator("main").evaluate((element, width) => { element.style.width = width + "px"; }, width);
    const layout = await bar.evaluate((el) => {
      const row = el.getBoundingClientRect();
      const boxes = [...el.querySelectorAll("button")].map((control) => control.getBoundingClientRect());
      return { overflow: el.scrollWidth - el.clientWidth, inside: boxes.every((box) => box.left >= row.left && box.right <= row.right && box.bottom <= row.bottom),
        sendGap: row.right - boxes.at(-1)!.right };
    });
    assert.deepEqual({ overflow: layout.overflow, inside: layout.inside }, { overflow: 0, inside: true }, `at ${width}px`);
    assert.ok(layout.sendGap <= 6, `the last button stays at the right edge at ${width}px, gap ${layout.sendGap}`);
  }
});
