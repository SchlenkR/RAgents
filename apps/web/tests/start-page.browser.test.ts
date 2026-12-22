import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, type Locator, type Page } from "playwright-core";
import { tailwindPlugin } from "./tailwind-plugin";
import { WORKSPACE_BINDING_OPTION_ID } from "../../../plugins/ragents.workspace/contract";
import type {} from "./start-page-fixture";

/** Builds the browser and VS Code panel with the same server templates and a connected workstation. */
const buildFixture = async (): Promise<string> => {
  await mkdir("/private/tmp/ragents-start-page", { recursive: true });
  const directory = await mkdtemp("/private/tmp/ragents-start-page/browser-");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const source = `${root}apps/web/src`;
  await build({
    entryPoints: [fileURLToPath(new URL("start-page-fixture.tsx", import.meta.url))],
    bundle: true, platform: "browser", format: "iife", jsx: "automatic", outfile: `${directory}/fixture.js`,
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      { name: "start-page-services", setup(builder) {
        builder.onLoad({ filter: /\/src\/PluginActivation\.ts$/ }, () => ({ contents: "export const usePluginActivation = () => window.startPageActivation;", loader: "js", resolveDir: source }));
        builder.onLoad({ filter: /\/src\/rpc\.ts$/ }, () => ({ contents: "export const rpc = { call: (...args) => window.startPageFixture.call(...args), subscribe: (...args) => window.startPageFixture.subscribe(...args) };", loader: "js" }));
      } },
      tailwindPlugin([source, `${root}plugins/ragents.workspace/web`, `${root}plugins/ragents.overseer/web`]),
    ], logLevel: "silent",
  });
  await writeFile(`${directory}/index.html`, '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>html,body{height:100%;margin:0}#root{height:100%}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
  return `file://${directory}/index.html`;
};

let fixtureUrl: Promise<string> | undefined;
const browserOnly = { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 120_000 };

const withPage = async (query: string, width: number, run: (page: Page) => Promise<void>) => {
  const url = await (fixtureUrl ??= buildFixture());
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  try {
    const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${url}?${query}`);
    try {
      await run(page);
      assert.deepEqual(errors, []);
    } catch (cause) {
      const shots = join(tmpdir(), "ragents-browser-shots");
      await mkdir(shots, { recursive: true });
      const failureName = `start-page-failed-${query.replace(/[^a-zA-Z0-9]/g, "-")}-${width}`;
      await page.screenshot({ path: join(shots, `${failureName}.png`) });
      await writeFile(join(shots, `${failureName}.html`), await page.content());
      throw cause;
    }
  } finally { await browser.close(); }
};

/** Waits for the measured header layout, then checks the actual controls and occupied rows. */
const checkHeader = async (page: Page, header: Locator) => {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const bounds = await header.boundingBox();
  assert.ok(bounds);
  const buttons = await header.getByRole("button").all();
  const rows: { top: number; bottom: number }[] = [];
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const button of buttons) {
    const box = await button.boundingBox();
    assert.ok(box);
    assert.ok(box.x >= bounds.x - 0.5 && box.x + box.width <= bounds.x + bounds.width + 0.5
      && box.y >= bounds.y - 0.5 && box.y + box.height <= bounds.y + bounds.height + 0.5,
      `Every direct control fits the header: ${JSON.stringify({ box, bounds })}`);
    assert.equal(await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return [[rect.left + 2, rect.top + rect.height / 2], [rect.right - 2, rect.top + rect.height / 2], [rect.left + rect.width / 2, rect.top + 2], [rect.left + rect.width / 2, rect.bottom - 2]]
        .every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)));
    }), true, "Every edge of a direct control can receive a physical click.");
    for (const other of boxes) {
      const overlapWidth = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
      const overlapHeight = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
      assert.ok(overlapWidth <= 0.5 || overlapHeight <= 0.5, "Header controls do not overlap.");
    }
    boxes.push(box);
  }
  for (const box of boxes.sort((first, second) => first.y - second.y)) {
    const last = rows.at(-1);
    if (last && box.y < last.bottom) last.bottom = Math.max(last.bottom, box.y + box.height);
    else rows.push({ top: box.y, bottom: box.y + box.height });
  }
  for (let index = 1; index < rows.length; index++) {
    assert.ok(rows[index]!.top - rows[index - 1]!.bottom <= 8.5, "Continuation rows have no empty vertical gap.");
  }
  const fixedRows = await header.locator("[data-header-fixed]").evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  }));
  const occupied = [...rows, ...fixedRows];
  assert.ok(Math.min(...occupied.map((row) => row.top)) - bounds.y <= 8.5
    && bounds.y + bounds.height - Math.max(...occupied.map((row) => row.bottom)) <= 8.5,
    "Header height follows its occupied fixed groups and continuation rows without spare rows.");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "The header creates no horizontal overflow.");
  return bounds;
};

const openStart = async (page: Page) => {
  const back = page.getByRole("button", { name: "Home", exact: true });
  if (await back.isVisible()) await back.click();
  await page.getByRole("searchbox", { name: "Search runs", exact: true }).waitFor();
  return page;
};

const templateTrigger = (page: Page) => page.getByRole("button", { name: "Templates", exact: true });
const templateItems = (page: Page) => page.locator('[data-slot="dropdown-menu-content"]').getByRole("group").getByRole("menuitem");
const templateLabels = ["Start Collection board", "Set up Clarify decision", "Start Discussion circle", "Start Word game"];

const chooseTemplate = async (page: Page, name: string) => {
  await templateTrigger(page).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};

/** Goes through the guide of the skill template and reads the offered machines in the preparation chat. */
const offeredMachines = async (page: Page) => {
  await page.getByRole("button", { name: "Use topic" }).click();
  const machines = page.getByRole("group", { name: "Workspace machine", exact: true });
  await machines.waitFor();
  return machines.getByRole("button").allTextContents();
};

const runsList = async (page: Page) => {
  const list = page.getByRole("list", { name: "Runs", exact: true });
  await list.waitFor();
  return list;
};

const calls = (page: Page, id: string) => page.evaluate((method) => window.startPageFixture.calls.filter((call) => call.id === method).map((call) => call.params), id);

test("the browser offers only the server for new runs, the run panel in VS Code also the workstation", browserOnly, async () => {
  await withPage("view=web", 1280, async (page) => {
    const start = await openStart(page);
    assert.equal(await start.locator("textarea").count(), 0, "home has no task input");
    assert.equal(await start.getByRole("combobox").count(), 0, "and no start options");
    await chooseTemplate(start, "Set up Clarify decision");
    assert.deepEqual(await offeredMachines(page), ["Server"]);
  });
  await withPage("view=panel&host=browser", 520, async (page) => {
    await chooseTemplate(page, "Set up Clarify decision");
    assert.deepEqual(await offeredMachines(page), ["Server"], "the run panel in the browser also starts only on the server");
  });
  await withPage("view=panel&host=vscode", 520, async (page) => {
    await page.waitForTimeout(200);
    await page.evaluate(() => window.startPageFixture.command({ type: "newRun", entryId: "demo.decision" }));
    assert.deepEqual(await offeredMachines(page), ["Server", "Workstation Notebook"]);
  });
});

test("the wide Runs view starts a chat directly and scripts and skills from the menu", browserOnly, async () => {
  await withPage("view=web", 1280, async (page) => {
    await openStart(page);
    await templateTrigger(page).click();
    await templateItems(page).first().waitFor();
    assert.deepEqual(await templateItems(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))), templateLabels);
    await page.getByRole("menuitem", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.locator("textarea").waitFor();
    assert.deepEqual(await calls(page, "ragents.chat.send"), [], "New chat opens the empty run, its task takes shape in the chat");
    assert.deepEqual(await calls(page, "ragents.startOptions.select"), [], "nothing is preset, the run starts on the server");

    await chooseTemplate(await openStart(page), "Start Discussion circle");
    await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.chat.start"));
    const [script] = await calls(page, "ragents.chat.start");
    assert.deepEqual({ entry: script?.entry, parameters: script?.parameters }, { entry: "demo.circle", parameters: {} }, "A script without declared parameters starts with none.");
    assert.deepEqual((await calls(page, "ragents.runs.scriptParameters")).map((call) => call.entry), ["demo.circle"], "The start first asked which parameters the script declares.");

    await chooseTemplate(await openStart(page), "Start Collection board");
    await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.chat.send"));
    const [skill] = await calls(page, "ragents.chat.send");
    assert.equal(skill?.entry, "demo.board");
    assert.match(String(skill?.text), /Use the skill board[\s\S]*Build a board for groceries\./, "a skill starts as in VS Code with its task");
  });
});

for (const [query, width] of [["view=web", 1280], ["view=panel&host=vscode", 520]] as const) {
  test(`a guided skill opens only its guide over home and then its preparation chat in the same dialog (${query})`, browserOnly, async () => {
    await withPage(query, width, async (page) => {
      const dialog = page.getByRole("dialog");
      for (const way of ["Close", "Escape"] as const) {
        await chooseTemplate(page, "Set up Clarify decision");
        await dialog.getByRole("button", { name: "Use topic", exact: true }).waitFor();
        assert.equal(await dialog.count(), 1, "the guide is the only dialog");
        await templateItems(page).first().waitFor({ state: "hidden" });
        assert.equal(await dialog.locator('[data-slot="card"]').count(), 0);
        await dialog.locator('[data-slot="popup-header"]').getByRole("heading", { name: "Clarify decision", exact: true }).waitFor();
        await dialog.getByRole("button", { name: "Use topic", exact: true }).click();
        await dialog.getByRole("region", { name: "Discuss task", exact: true }).waitFor();
        assert.equal(await page.getByRole("dialog").count(), 1, "the preparation chat follows in the same dialog");
        assert.equal(await dialog.getByRole("heading", { name: "Prepare task", exact: true }).count(), 1);
        assert.equal(await dialog.getByRole("button", { name: "Back", exact: true }).count(), 0, "there is no way back to a selection");
        assert.equal(await dialog.getByRole("menuitem").count(), 0);
        if (way === "Close") await dialog.getByRole("button", { name: "Close", exact: true }).click();
        else await page.keyboard.press("Escape");
        await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
        await page.getByRole("searchbox", { name: "Search runs" }).waitFor();
        assert.equal(await page.locator('[role="dialog"], [data-slot="dialog-overlay"]').count(), 0, `${way} leaves nothing open`);
        assert.deepEqual(await calls(page, "ragents.chat.send"), [], "closing the preparation starts no run");
      }
    });
  });
}

test("home locks both start controls until the next panel state", browserOnly, async () => {
  await withPage("view=start", 1280, async (page) => {
    const trigger = templateTrigger(page);
    const chat = page.getByRole("button", { name: "New chat", exact: true });
    const checkPending = async () => {
      await templateItems(page).first().waitFor({ state: "hidden" });
      assert.equal(await trigger.isDisabled(), true);
      assert.equal(await chat.isDisabled(), true);
      assert.equal(await chat.getAttribute("aria-busy"), "true");
      assert.match(await chat.innerText(), /Starting/);
      assert.equal(await chat.locator('[data-slot="spinner"]').count(), 1);
      const started = (await calls(page, "panel.newRun")).length;
      await chat.click({ force: true });
      assert.equal((await calls(page, "panel.newRun")).length, started);
      await page.evaluate(() => window.startPageFixture.renewPanel());
      await chat.locator('[data-slot="spinner"]').waitFor({ state: "detached" });
      assert.equal(await trigger.isEnabled(), true);
      assert.equal(await chat.isEnabled(), true);
      assert.doesNotMatch(await chat.innerText(), /Starting/);
    };
    await chooseTemplate(page, "Start Discussion circle");
    assert.deepEqual(await calls(page, "panel.newRun"), [{ action: "newRun", name: "local", entryId: "demo.circle" }]);
    await checkPending();
    await chat.click();
    assert.deepEqual((await calls(page, "panel.newRun")).at(-1), { action: "newRun", name: "local" });
    await checkPending();
  });
});

test("the narrow template menu keeps descriptions and locks both start controls during a start", browserOnly, async () => {
  await withPage("view=start", 520, async (page) => {
    const trigger = templateTrigger(page);
    const chat = page.getByRole("button", { name: "New chat", exact: true });
    await trigger.press("Enter");
    const items = templateItems(page);
    await items.first().waitFor();
    assert.deepEqual(await items.evaluateAll((entries) => entries.map((entry) => entry.getAttribute("aria-label"))), templateLabels);
    assert.match(await items.nth(1).innerText(), /The guide asks for the topic first/);
    await items.nth(2).press("Enter");
    await items.first().waitFor({ state: "hidden" });
    assert.deepEqual(await calls(page, "panel.newRun"), [{ action: "newRun", name: "local", entryId: "demo.circle" }]);
    assert.equal(await trigger.isDisabled(), true);
    const pending = page.getByRole("button").filter({ hasText: "Starting ..." });
    assert.equal(await pending.isDisabled(), true);
    assert.equal(await pending.getAttribute("aria-busy"), "true");
    await page.evaluate(() => window.startPageFixture.renewPanel());
    await pending.waitFor({ state: "hidden" });
    assert.equal(await trigger.isEnabled(), true);
    await chat.click();
    assert.deepEqual((await calls(page, "panel.newRun")).at(-1), { action: "newRun", name: "local" });
  });
});

test("templates keep their descriptions and actions in place on hover and keyboard focus in both themes and hosts", browserOnly, async () => {
  const shots = join(tmpdir(), "ragents-browser-shots");
  await mkdir(shots, { recursive: true });
  for (const view of ["web", "start"] as const) {
    for (const theme of ["light", "dark"] as const) {
      await withPage(`view=${view}`, view === "web" ? 1280 : 320, async (page) => {
        await templateTrigger(page).waitFor();
        await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
        await templateTrigger(page).click();
        const menu = page.locator('[data-slot="dropdown-menu-content"]');
        await menu.locator('[data-slot="popup-header"]').getByText("Templates", { exact: true }).waitFor();
        assert.equal(await menu.locator('[data-slot="card"], [title]').count(), 0);
        await menu.evaluate(async (element) => { await Promise.all(element.getAnimations().map((animation) => animation.finished)); });
        const items = templateItems(page);
        const rows = await items.evaluateAll((entries) => entries.map((entry) => {
          const title = entry.querySelector("span > span:first-child")!;
          const description = title.nextElementSibling!;
          const icon = entry.querySelector("svg")!;
          return {
            name: entry.getAttribute("aria-label"), title: title.getBoundingClientRect().toJSON(),
            icon: icon.getBoundingClientRect().toJSON(), description: description.getBoundingClientRect().toJSON(),
            clipped: description.scrollWidth > description.clientWidth || description.scrollHeight > description.clientHeight,
            rule: getComputedStyle(entry).borderTopWidth, padding: getComputedStyle(entry).paddingBlock,
          };
        }));
        assert.deepEqual(rows.map((row) => row.name), templateLabels);
        for (const [index, row] of rows.entries()) {
          assert.ok(row.icon.width > 0 && row.icon.right <= row.title.left);
          assert.equal(row.clipped, false);
          assert.ok(Math.abs(row.description.top - row.title.bottom - 2) < 1);
          assert.equal(row.padding, "12px");
          if (index > 0) {
            assert.equal(row.rule, "1px");
            assert.ok(row.title.top - rows[index - 1]!.description.bottom >= 24);
          }
        }
        await page.screenshot({ animations: "disabled", path: join(shots, `start-menu-${view}-${theme}.png`) });
        const item = items.nth(1);
        const rect = await item.boundingBox();
        await item.hover();
        await item.locator("svg").waitFor();
        assert.equal(await item.evaluate((element) => element.hasAttribute("data-highlighted")), true);
        assert.deepEqual(await item.boundingBox(), rect);
        await page.keyboard.press("ArrowUp");
        await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Start Collection board");
        assert.equal(await items.first().evaluate((element) => element.hasAttribute("data-highlighted")), true);
        await page.keyboard.press("Enter");
        if (view === "start") assert.deepEqual(await calls(page, "panel.newRun"), [{ action: "newRun", name: "local", entryId: "demo.board" }]);
        else await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.chat.send" && call.params.entry === "demo.board"));
      });
    }
  }
});

test("a template clicked from the VS Code home asks the host and retains its workstation folder", browserOnly, async () => {
  await withPage("view=panel&host=vscode", 520, async (page) => {
    await openStart(page);
    assert.equal(await page.getByRole("list", { name: "Server", exact: true }).count(), 0);
    await chooseTemplate(page, "Start Discussion circle");
    await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.chat.start"));
    const notifications = await page.evaluate(() => window.startPageFixture.notifications);
    assert.ok(notifications.some((message) => message.type === "newRun" && message.entryId === "demo.circle"));
    const binding = (await calls(page, "ragents.startOptions.select")).find((call) => call.optionId === WORKSPACE_BINDING_OPTION_ID);
    assert.deepEqual(binding?.value, { machine: { client: "laptop-01", label: "Notebook" }, folder: { path: "/home/user/project" } },
      "The host's selection reaches the server before the template starts.");
    const order = await page.evaluate(() => window.startPageFixture.calls.map((call) => call.id));
    assert.ok(order.indexOf("ragents.startOptions.select") < order.indexOf("ragents.chat.start"));
  });
});

/** In the empty run after New chat: the chat input that shows model and thinking level when the right allows it. */
const openNewChat = async (page: Page, view: "web" | "panel") => {
  if (view === "web") {
    const start = await openStart(page);
    await start.getByRole("button", { name: "New chat", exact: true }).click();
  } else {
    await page.waitForTimeout(200);
    await page.evaluate(() => window.startPageFixture.command({ type: "newRun" }));
  }
  await page.locator("textarea").waitFor();
  await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.startOptions.list"));
};

for (const [view, query, width] of [["web", "view=web", 1280], ["panel", "view=panel&host=vscode", 520]] as const) {
  test(`model and thinking level are in the chat of the empty run and apply from the first message (${view})`, browserOnly, async () => {
    await withPage(query, width, async (page) => {
      await openNewChat(page, view);
      const model = page.getByRole("combobox", { name: "Model" });
      const options = page.locator('[data-slot="select-content"][data-open]').getByRole("option");
      await model.click();
      await options.first().waitFor();
      assert.deepEqual(await options.allTextContents(), ["openrouter/z-ai/glm-5.3-flash", "openrouter/qwen/qwen3.8-max"], "only the models of the profile");
      await options.filter({ hasText: "openrouter/qwen/qwen3.8-max" }).click();
      const reasoning = page.getByRole("combobox", { name: "Reasoning" });
      await reasoning.click();
      await options.first().waitFor();
      assert.deepEqual(await options.allTextContents(), ["off", "low", "high"], "only the levels of the model");
      await options.filter({ hasText: /^low$/ }).click();
      await page.waitForFunction(() => window.startPageFixture.calls.filter((call) => call.id === "ragents.startOptions.select").length === 2);
      await page.locator("textarea").fill("First message");
      await page.locator("textarea").press("Enter");
      await page.waitForFunction(() => window.startPageFixture.calls.some((call) => call.id === "ragents.chat.send"));
      const order = await page.evaluate(() => window.startPageFixture.calls.filter((call) => call.id === "ragents.startOptions.select" || call.id === "ragents.chat.send")
        .map((call) => call.id === "ragents.chat.send" ? "send" : JSON.stringify(call.params.value)));
      assert.deepEqual(order, [JSON.stringify({ model: "qwen/qwen3.8-max" }), JSON.stringify({ model: "qwen/qwen3.8-max", thinking: "low" }), "send"], "the choice is fixed before the first message");
      await page.waitForFunction(() => window.startPageFixture.calls.filter((call) => call.id === "ragents.startOptions.list").length >= 2);
      await model.waitFor();
      assert.equal(await model.isEnabled(), true, "after the start the model choice stays in the chat");
      assert.match(await model.textContent() ?? "", /qwen\/qwen3\.8-max/);
      assert.match(await reasoning.textContent() ?? "", /low/, "the selected thinking level stays in the chat");
    });
  });
}

test("without runs.inspect the chat shows no model choice, neither in the browser nor in VS Code", browserOnly, async () => {
  for (const [view, query, width] of [["web", "view=web&rights=plain", 1280], ["panel", "view=panel&host=vscode&rights=plain", 520]] as const) {
    await withPage(query, width, async (page) => {
      await openNewChat(page, view);
      assert.equal(await page.getByRole("combobox", { name: "Model" }).count(), 0, view);
      assert.equal(await page.getByRole("combobox", { name: "Reasoning" }).count(), 0, view);
    });
  }
});


for (const host of ["browser", "vscode"] as const) {
  for (const width of [380, 1600]) {
    test(`panel pages retain their bottom clearance at ${width}px in ${host}`, browserOnly, async () => {
      await withPage(`view=${host === "browser" ? "web" : "panel"}&host=${host}`, width, async (page) => {
        await page.setViewportSize({ width, height: 200 });
        await openStart(page);
        const checkBottom = async () => {
          const metrics = await page.locator("main[data-page]").evaluate((main) => {
            main.scrollTop = main.scrollHeight;
            return {
              padding: parseFloat(getComputedStyle(main).paddingBottom),
              spacing: getComputedStyle(main).getPropertyValue("--spacing").trim(),
              gap: main.getBoundingClientRect().bottom - main.firstElementChild!.getBoundingClientRect().bottom,
              scrollable: main.scrollHeight > main.clientHeight,
              overflow: main.scrollWidth > main.clientWidth,
            };
          });
          assert.equal(metrics.spacing, "4px");
          assert.equal(metrics.padding, 48);
          assert.equal(metrics.scrollable, true, "the check reaches the actual scroll end");
          assert.ok(Math.abs(metrics.gap - metrics.padding) < 1, JSON.stringify(metrics));
          assert.equal(metrics.overflow, false);
        };
        await checkBottom();
        await page.getByRole("searchbox", { name: "Search runs" }).waitFor();
      });
    });
  }
}

test("Runs reveals its heading at 1200 pixels of panel content and keeps the start menu beside the tabs", browserOnly, async () => {
  await withPage("view=web", 1600, async (page) => {
    await openStart(page);
    await runsList(page);
    const panel = page.locator('main[data-page="runs"] > div').first();
    for (const width of [1199, 1200]) {
      await panel.evaluate((element, width) => { element.style.width = `${width}px`; }, width);
      const heading = await page.getByRole("heading", { level: 1, name: "Runs", exact: true }).boundingBox();
      assert.ok(heading && (width === 1200 ? heading.width > 1 : heading.width === 1));
      const tabs = await page.getByRole("tablist", { name: "Run views" }).boundingBox();
      const trigger = await templateTrigger(page).boundingBox();
      assert.ok(trigger && tabs && trigger.x >= tabs.x + tabs.width && trigger.y < tabs.y + tabs.height && tabs.y < trigger.y + trigger.height);
    }
  });
});

test("New chat alone sits beside the run views without a menu in the VS Code sidebar", browserOnly, async () => {
  await withPage("view=panel&host=vscode&chatOnly=1", 350, async (page) => {
    await openStart(page);
    const chat = page.getByRole("button", { name: "New chat", exact: true });
    await chat.waitFor();
    assert.equal(await page.getByRole("button", { name: "Templates", exact: true }).count(), 0);
    for (const width of [350, 480, 600]) {
      await page.setViewportSize({ width, height: 820 });
      const row = await chat.boundingBox();
      const tabs = await page.getByRole("tablist", { name: "Run views" }).boundingBox();
      const search = await page.getByRole("searchbox", { name: "Search runs" }).boundingBox();
      assert.ok(row && tabs && search);
      assert.ok(row.x >= tabs.x + tabs.width && row.y < tabs.y + tabs.height && tabs.y < row.y + row.height);
      assert.ok(row.height < 48 && search.y >= row.y + row.height, JSON.stringify({ row, search }));
    }
  });
});

for (const view of ["web", "start"] as const) {
  for (const width of [220, 320, 400, 600, 900, 1100, 1600, 2600, 6000]) {
    test(`fixed home stays bounded and adapts its start controls at ${width}px (${view})`, browserOnly, async () => {
      await withPage(`view=${view}`, width, async (page) => {
        await openStart(page);
        await runsList(page);
        const metrics = await page.locator('main[data-page="runs"]').evaluate((main) => {
          const content = main.firstElementChild!.getBoundingClientRect();
          const runs = main.querySelector<HTMLElement>('section[aria-label="Run list"]')!.getBoundingClientRect();
          const search = main.querySelector<HTMLInputElement>('input[aria-label="Search runs"]')!.getBoundingClientRect();
          return {
            width: content.width, left: content.left, hostWidth: main.clientWidth, hostLeft: main.getBoundingClientRect().left,
            runs: { left: runs.left, width: runs.width },
            searchWidth: search.width,
            overflow: main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth,
          };
        });
        assert.ok(metrics.width > 0 && metrics.width <= 1280, JSON.stringify(metrics));
        assert.ok(Math.abs(metrics.left - metrics.hostLeft - (metrics.hostWidth - metrics.width) / 2) < 2);
        assert.equal(metrics.overflow, false, JSON.stringify(metrics));
        assert.ok(metrics.searchWidth > 0 && metrics.searchWidth <= metrics.runs.width);
        assert.ok(Math.abs(metrics.runs.width - Math.min(metrics.width, 1024)) < 1);
        assert.ok(Math.abs(metrics.runs.left - metrics.left - (metrics.width - metrics.runs.width) / 2) < 1);
        assert.equal(await templateTrigger(page).isVisible(), true);
        assert.equal(await page.getByRole("button", { name: "New chat", exact: true }).isVisible(), true);
        assert.equal(await page.getByRole("button", { name: "Edit Start", exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: "Add widget", exact: true }).count(), 0);
        assert.equal(await page.locator('[data-resize-handle]').count(), 0);
      });
    });
  }
}

for (const host of ["browser", "vscode"] as const) {
  for (const width of [1400, 420]) {
    test(`the global coordinator opens below its button with a tall chat at ${width}px in ${host}`, browserOnly, async (context) => {
      await withPage(`view=${host === "browser" ? "web" : "panel"}&host=${host}&coordinator=1`, width, async (page) => {
        const trigger = page.getByRole("button", { name: "Global coordinator", exact: true });
        const history = page.getByRole("region", { name: "Global coordinator", exact: true });
        const measure = async () => {
          await page.evaluate(async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
              .map((animation) => animation.finished.catch(() => undefined)));
          });
          const [field, panel, chat, composer] = await Promise.all([
            trigger.boundingBox(), history.boundingBox(), history.locator('[data-chat="panel"]').boundingBox(), history.locator('[data-chat="composer"]').boundingBox(),
          ]);
          const viewport = page.viewportSize()!;
          assert.ok(field && panel && chat && composer);
          const left = Math.max(8, Math.min(field.x, viewport.width - panel.width - 8));
          assert.ok(Math.abs(panel.x - left) < 1, `The chat aligns with its button, shifted only for viewport padding: ${JSON.stringify({ field, panel })}`);
          assert.ok(Math.abs(panel.y - field.y - field.height - 8) < 1, "The chat opens directly below its button, including in a wrapping header.");
          const availableHeight = viewport.height - panel.y - 8;
          const minimumHeight = Math.min(viewport.height * 0.8, availableHeight);
          assert.ok(panel.height >= minimumHeight - 0.5, `The chat uses 80 percent of the viewport when its anchored space permits: ${panel.height}/${minimumHeight}`);
          assert.ok(panel.x >= 8 && panel.x + panel.width <= viewport.width - 8 && panel.y + panel.height <= viewport.height - 8 + 1, `The whole chat respects viewport padding: ${JSON.stringify({ panel, viewport })}`);
          assert.ok(Math.abs(panel.width - Math.min(800, viewport.width - 16)) < 1, "The chat keeps a readable width when its field is narrow.");
          const inset = await history.evaluate((element) => {
            const style = getComputedStyle(element);
            return parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
          });
          assert.ok(Math.abs(chat.y + chat.height - panel.y - panel.height + inset) < 1, "The chat fills the panel down to its bottom padding.");
          assert.ok(Math.abs(composer.y + composer.height - chat.y - chat.height) < 1, "The composer stays at the bottom of the chat.");
          assert.equal(await history.evaluate((element) => element.scrollWidth > element.clientWidth), false);
        };
        await trigger.click();
        await history.getByRole("textbox", { name: "Ask the global coordinator", exact: true }).waitFor();
        const heading = history.locator('[data-slot="popup-header"]');
        await heading.getByRole("combobox", { name: "Model", exact: true }).waitFor();
        await heading.getByRole("button", { name: "Reset conversation", exact: true }).waitFor();
        await measure();
        await page.keyboard.press("Escape");
        await history.waitFor({ state: "hidden" });
        if (host === "browser") {
          await (await runsList(page)).getByRole("button").first().click();
        } else {
          await page.evaluate(() => window.startPageFixture.command({ type: "selectRun", runId: "existing" }));
        }
        await page.getByRole("button", { name: "Stop run", exact: true }).waitFor();
        await trigger.click();
        await history.waitFor();
        await measure();
        const shots = join(tmpdir(), "ragents-browser-shots");
        await mkdir(shots, { recursive: true });
        const screenshot = join(shots, `global-coordinator-${host}-${width}.png`);
        await page.screenshot({ path: screenshot });
        context.diagnostic(`Screenshot: ${screenshot}`);
        for (const height of [1400, 300]) {
          await page.setViewportSize({ width, height });
          await measure();
        }
      });
    });
  }

  test(`one shared header retains the coordinator and run actions (${host})`, browserOnly, async () => {
    await withPage(`view=${host === "browser" ? "web" : "panel"}&host=${host}&coordinator=1`, 1280, async (page) => {
      await templateTrigger(page).waitFor();
      assert.equal(await page.getByRole("list", { name: "Server", exact: true }).count(), 0, "The selected server supplies its own home page.");
      const header = page.locator("header").filter({ has: page.locator('[data-slot="overseer-toolbar"]') });
      const coordinator = header.getByRole("button", { name: "Global coordinator", exact: true });
      await coordinator.click();
      const history = page.getByRole("region", { name: "Global coordinator", exact: true });
      await history.waitFor();
      const draft = history.getByRole("textbox", { name: "Ask the global coordinator", exact: true });
      await page.waitForFunction(() => document.activeElement?.closest("#overseer-dropdown") !== null && document.activeElement instanceof HTMLTextAreaElement);
      const input = await draft.elementHandle();
      await page.keyboard.type("Unsent coordinator draft");
      await page.keyboard.press("Escape");
      await history.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent === "Global coordinator", undefined, { timeout: 2000 });
      assert.equal(await header.count(), 1);
      const homeHeader = await checkHeader(page, header);
      assert.equal(homeHeader.height, 32);
      const shots = join(tmpdir(), "ragents-browser-shots");
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `header-${host}-start.png`) });
      const logo = header.getByRole("button", { name: "Home", exact: true });
      assert.equal(await logo.count(), 1, "the logo is the way back home");
      assert.equal(await page.getByPlaceholder("Ask the global coordinator").count(), 1, "home has no second coordinator chat");
      if (host === "browser") {
        await page.getByRole("list", { name: "Runs", exact: true }).getByRole("button").first().click();
      } else {
        await page.evaluate(() => window.startPageFixture.command({ type: "selectRun", runId: "existing" }));
      }
      await header.getByRole("button", { name: "Stop run", exact: true }).waitFor();
      assert.equal(await logo.count(), 1, "the run header has no separate back arrow");
      await coordinator.click();
      await history.waitFor();
      assert.equal(await draft.evaluate((element, original) => element === original, input), true);
      assert.equal(await draft.inputValue(), "Unsent coordinator draft");
      await page.keyboard.press("Escape");
      await history.waitFor({ state: "hidden" });
      const visibleAction = async (button: Locator) => {
        const bounds = await button.boundingBox();
        const headerBounds = await header.boundingBox();
        assert.ok(bounds && headerBounds);
        assert.ok(bounds.x >= headerBounds.x && bounds.x + bounds.width <= headerBounds.x + headerBounds.width, JSON.stringify({ bounds, headerBounds }));
        assert.ok(bounds.y >= headerBounds.y && bounds.y + bounds.height <= headerBounds.y + headerBounds.height, "Layout controls fit the shared header height.");
        assert.equal(await button.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return [[rect.left + 2, rect.top + rect.height / 2], [rect.right - 2, rect.top + rect.height / 2], [rect.left + rect.width / 2, rect.top + 2], [rect.left + rect.width / 2, rect.bottom - 2]].every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)));
        }), true, "The action container does not clip the buttons.");
      };
      if (host === "browser") {
        const reset = header.getByRole("button", { name: "Reset layout", exact: true });
        await reset.waitFor();
        assert.equal(await page.locator('[data-docking="workspace"]').getByRole("button", { name: "Reset layout", exact: true }).count(), 0, "Layout actions are mounted in the shared header.");
        await page.getByRole("button", { name: "Close Chat", exact: true }).click();
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const openChat = header.getByRole("group", { name: "Layout actions" }).getByRole("button", { name: "Chat", exact: true });
        await openChat.waitFor();
        assert.equal(await openChat.getAttribute("aria-pressed"), "false", "A closed view keeps its button.");
        await page.screenshot({ path: join(shots, "header-browser-direct-actions.png") });
        await visibleAction(openChat);
        await visibleAction(reset);
        await openChat.click();
        await page.getByRole("tab", { name: "Chat", exact: true }).waitFor();
        assert.equal(await openChat.getAttribute("aria-pressed"), "true", "A shown view stays listed as pressed.");
        await page.getByRole("button", { name: "Close Chat", exact: true }).click();
        await page.setViewportSize({ width: 520, height: 820 });
        await checkHeader(page, header);
        await visibleAction(openChat);
        await visibleAction(reset);
        await visibleAction(header.getByRole("button", { name: "Empty space", exact: true }));
        assert.equal(await openChat.getAttribute("aria-pressed"), "false");
        assert.equal(await header.getByRole("button", { name: /^All windows/ }).count(), 0);
        await page.screenshot({ path: join(shots, "header-browser-narrow-actions.png") });
        await openChat.click();
        await page.getByRole("tab", { name: "Chat", exact: true }).waitFor();
        assert.equal(await openChat.getAttribute("aria-pressed"), "true", "A narrow direct button restores Chat.");
        await page.setViewportSize({ width: 1280, height: 820 });
        await checkHeader(page, header);
        await openChat.waitFor();
      } else {
        assert.equal(await header.getByRole("button", { name: "Reset layout", exact: true }).count(), 0);
      }
      const wideHeader = await checkHeader(page, header);
      assert.equal(wideHeader.height, homeHeader.height);
      await coordinator.focus();
      const focusedCoordinator = await coordinator.elementHandle();
      for (const width of [520, 320, 200]) {
        await page.setViewportSize({ width, height: 820 });
        const narrowHeader = await checkHeader(page, header);
        assert.equal(await coordinator.evaluate((element, original) => element === original && document.activeElement === element, focusedCoordinator), true, "Resizing retains the focused coordinator control.");
        if (width <= 320) assert.ok(narrowHeader.height > wideHeader.height, "Both hosts grow the header when its controls wrap.");
        for (const button of await header.getByRole("button").all()) await visibleAction(button);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "The panel has no horizontal scroll.");
        const content = await page.locator("main:visible").boundingBox();
        assert.ok(content && content.y >= narrowHeader.y + narrowHeader.height, "The content starts below the wrapping header.");
        await page.screenshot({ path: join(shots, `header-${host}-wrapped-${width}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
      const restoredHeader = await checkHeader(page, header);
      assert.ok(Math.abs(restoredHeader.height - wideHeader.height) < 1, "Widening removes the continuation rows again.");
      assert.equal(await coordinator.evaluate((element, original) => element === original && document.activeElement === element, focusedCoordinator), true);
      await coordinator.click();
      await history.waitFor();
      assert.equal(await draft.evaluate((element, original) => element === original, input), true);
      assert.equal(await draft.inputValue(), "Unsent coordinator draft", "Resizing retains the coordinator draft.");
      await page.screenshot({ path: join(shots, `header-${host}-run-coordinator.png`) });
      await page.keyboard.press("Escape");
      await history.waitFor({ state: "hidden" });
      await logo.focus();
      await page.keyboard.press("Enter");
      const templates = templateTrigger(page);
      await templates.waitFor();
      assert.equal(await header.getByRole("button", { name: "Stop run", exact: true }).count(), 0, "The logo leads back to this server's home.");
      if (host === "vscode") {
        assert.ok((await page.evaluate(() => window.startPageFixture.notifications)).some((message) => message.type === "showStart"));
      }
      await header.getByRole("button", { name: "Runs", exact: true }).click();
      await page.getByRole("heading", { name: "Runs", exact: true }).waitFor();
      const runs = page.getByRole("list", { name: "Runs", exact: true });
      assert.equal(await runs.getByRole("listitem").filter({ has: page.getByRole("button") }).count(), 1);
      assert.equal(await runs.getByRole("button").filter({ hasText: "Existing run" }).count(), 1);
      assert.equal(await page.locator('[data-cell="connection"]').count(), 0);
      await coordinator.click();
      await history.waitFor();
      assert.equal(await draft.evaluate((element, original) => element === original, input), true, "Start, run, and Runs keep the server's coordinator mounted.");
      assert.equal(await draft.inputValue(), "Unsent coordinator draft");
      await page.keyboard.press("Escape");
      await history.waitFor({ state: "hidden" });
      await logo.click();
      await templates.waitFor();
      await chooseTemplate(page, "Set up Clarify decision");
      await page.getByRole("button", { name: "Cancel guide", exact: true }).click();
      await templates.waitFor();
      await coordinator.click();
      await history.waitFor();
      assert.equal(await draft.evaluate((element, original) => element === original, input), true, "Cancelling a guide stays in this server's frame.");
      assert.equal(await draft.inputValue(), "Unsent coordinator draft");
    });
  });
}

test("returning from a run shows the same home with its scroll position", browserOnly, async () => {
  await withPage("view=web&host=browser", 1280, async (page) => {
    await page.setViewportSize({ width: 1280, height: 180 });
    const start = page.locator('main[data-page="runs"]');
    await templateTrigger(page).waitFor();
    await start.evaluate((element) => { element.scrollTop = 40; });
    const run = page.getByRole("list", { name: "Runs", exact: true }).getByRole("button").first();
    await run.scrollIntoViewIfNeeded();
    const scrolled = await start.evaluate((element) => element.scrollTop);
    assert.ok(scrolled > 0, "the short window lets home scroll");
    const original = await start.elementHandle();
    await run.click();
    await start.waitFor({ state: "hidden" });
    await page.locator("header").getByRole("button", { name: "Home", exact: true }).click();
    await start.waitFor();
    assert.equal(await start.evaluate((element, before) => element === before, original), true, "home stays mounted behind the run");
    assert.equal(await start.evaluate((element) => element.scrollTop), scrolled, "home keeps its scroll position");
  });
});

test("the VS Code run header adds occupied continuation rows and removes them when widened", browserOnly, async () => {
  await withPage("view=panel&host=vscode&windows=1&coordinator=1", 1280, async (page) => {
    await templateTrigger(page).waitFor();
    await page.evaluate(() => {
      window.startPageFixture.views.add("existing");
      window.startPageFixture.command({ type: "selectRun", runId: "existing" });
    });
    const header = page.locator("header").filter({ has: page.locator('[data-slot="overseer-toolbar"]') });
    await header.getByRole("button", { name: "Run script", exact: true }).waitFor();
    const apps = header.getByRole("group", { name: "Layout actions", exact: true });
    assert.equal(await apps.getByRole("button").count(), 6, "All mini-app controls remain direct.");
    const wide = await checkHeader(page, header);
    const settings = header.getByRole("button", { name: "Settings", exact: true });
    await settings.focus();
    const original = await settings.elementHandle();
    for (const width of [700, 320, 200]) {
      await page.setViewportSize({ width, height: 820 });
      const narrow = await checkHeader(page, header);
      if (width <= 320) assert.ok(narrow.height > wide.height, `The controls add continuation rows at ${width}px.`);
      assert.equal(await settings.evaluate((element, previous) => element === previous && document.activeElement === element, original), true,
        "Packing controls retains their DOM identity and keyboard focus.");
      assert.equal(await apps.getByRole("button").count(), 6);
      assert.equal(await header.getByRole("button", { name: /^All windows/ }).count(), 0);
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    const restored = await checkHeader(page, header);
    assert.ok(Math.abs(restored.height - wide.height) < 1, "A wider panel removes the extra rows.");
    assert.equal(await settings.evaluate((element, previous) => element === previous && document.activeElement === element, original), true);
  });
});

test("a narrow VS Code panel keeps more than five mini-app buttons direct and opens their editor tabs", browserOnly, async () => {
  await withPage("view=panel&host=vscode&windows=1", 320, async (page) => {
    await templateTrigger(page).waitFor();
    await page.evaluate(() => {
      window.startPageFixture.views.add("existing");
      window.startPageFixture.command({ type: "selectRun", runId: "existing" });
    });
    const apps = page.getByRole("group", { name: "Layout actions", exact: true });
    await apps.waitFor();
    assert.deepEqual(await apps.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))),
      ["Notes", "Board", "Plan", "Map", "Log", "Preview"]);
    const header = page.locator("header");
    for (const width of [320, 200]) {
      await page.setViewportSize({ width, height: 820 });
      await checkHeader(page, header);
      const bounds = await apps.boundingBox();
      assert.ok(bounds);
      for (const button of await apps.getByRole("button").all()) {
        assert.equal(await button.isVisible(), true);
        const rect = await button.boundingBox();
        assert.ok(rect && rect.x >= bounds.x - 0.5 && rect.x + rect.width <= bounds.x + bounds.width + 0.5);
        assert.ok(rect.y >= bounds.y - 0.5 && rect.y + rect.height <= bounds.y + bounds.height + 0.5);
        await button.click();
      }
      assert.ok(new Set(await apps.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top))).size > 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(await apps.getByRole("button", { name: /^All windows/ }).count(), 0);
    }
    assert.deepEqual(await page.evaluate(() => window.startPageFixture.notifications.filter((entry) => entry.type === "openInCenter").map((entry) => entry.elementId)),
      ["notes", "board", "plan", "map", "log", "preview", "notes", "board", "plan", "map", "log", "preview"], "every direct button requests its editor tab");
  });
});

test("the VS Code panel offers to continue the owner's server run in the window's folder and opens the copy", browserOnly, async () => {
  await withPage("view=panel&host=vscode&windows=1&owned=1", 520, async (page) => {
    await templateTrigger(page).waitFor();
    const entry = page.locator("[data-bar=entry]:visible").filter({ hasText: "Continue in this folder" });
    const select = (runId: string) => page.evaluate((id) => {
      window.startPageFixture.views.add(id);
      window.startPageFixture.command({ type: "selectRun", runId: id });
    }, runId);
    const offer = (folders: string[] | null) => page.evaluate((offered) => window.startPageFixture.command({
      type: "workstation", workstation: offered && { id: "laptop-01", label: "Notebook", folders: offered },
    }), folders);
    const input = page.locator("[data-chat=composer] textarea:visible");
    await select("server-run");
    await input.waitFor();
    assert.equal(await entry.count(), 0, "Without a registered workstation there is no entry.");
    await offer(["/home/user/project"]);
    await entry.waitFor();
    assert.match(await entry.textContent() ?? "", /project on Notebook/);
    for (const other of ["fixed-run", "shared-run"]) {
      await select(other);
      await entry.waitFor({ state: "detached" });
      await input.waitFor();
      assert.equal(await entry.count(), 0, `${other} is not offered.`);
      await select("server-run");
      await entry.waitFor();
    }
    await offer(null);
    await entry.waitFor({ state: "detached" });
    await offer(["/home/user/project"]);
    await entry.click();
    await page.getByRole("button", { name: "Continue in a copy" }).click();
    await page.waitForFunction(() => window.startPageFixture.notifications.some((message) => message.type === "runChanged" && message.runId === "copy"));
    await entry.waitFor({ state: "detached" });
    const requests = await page.evaluate(() => window.startPageFixture.calls.filter(({ id }) => id === "ragents.workspace.continueRun").map(({ params }) => params));
    assert.deepEqual(requests.map(({ runId, client, path }) => ({ runId, client, path })), [{ runId: "server-run", client: "laptop-01", path: "/home/user/project" }]);
  });
});
