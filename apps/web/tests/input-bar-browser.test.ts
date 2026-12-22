import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, webkit, type Browser, type Locator, type Page } from "playwright-core";
import { tailwindPlugin } from "./tailwind-plugin";
import type {} from "./input-bar-fixture";

const browserOnly = { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000 };

const buildFixture = async (): Promise<string> => {
  await mkdir("/private/tmp/ragents-input-bar", { recursive: true });
  const directory = await mkdtemp("/private/tmp/ragents-input-bar/browser-");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  await build({
    entryPoints: [fileURLToPath(new URL("input-bar-fixture.tsx", import.meta.url))],
    bundle: true, platform: "browser", format: "iife", jsx: "automatic", outfile: `${directory}/fixture.js`,
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      { name: "input-bar-rpc", setup(builder) {
        builder.onLoad({ filter: /\/src\/rpc\.ts$/ }, () => ({ contents: "export const rpc = { call: async (contract, input) => { if (contract.id !== 'ragents.chat.contextUsage') window.barFixture.calls.push([contract.id, input]); const answer = window.barFixture.answers[contract.id]?.shift(); if (typeof answer === 'string') throw new Error(answer); return answer ?? null; }, subscribe: () => () => {} };" }));
      } },
      tailwindPlugin([`${root}apps/web/src`, `${root}plugins/ragents.orchestration/web`, `${root}plugins/ragents.ask/web`, `${root}plugins/ragents.todo/web`, `${root}plugins/ragents.workspace/web`]),
    ], logLevel: "silent",
  });
  await writeFile(`${directory}/index.html`, '<!doctype html><html><head><link rel="stylesheet" href="fixture.css"><style>html,body{height:100%;margin:0}#root{height:calc(100% - 40px);display:flex}#outside{height:40px}</style></head><body><button id="outside">Outside</button><div id="root"></div><script src="fixture.js"></script></body></html>');
  return `file://${directory}/index.html`;
};

const launch = async (context: TestContext, engine: "chromium" | "webkit" = "chromium"): Promise<Browser> => {
  const browser = await (engine === "webkit" ? webkit.launch({ headless: true })
    : chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }));
  context.after(() => browser.close());
  return browser;
};

const open = async (browser: Browser, url: string, viewport: { width: number; height: number }, chat?: { actor?: string }): Promise<{ page: Page; errors: string[] }> => {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  if (chat) {
    await page.addInitScript(({ actor }) => localStorage.setItem("ragents.orchestration.run-navigation:dock",
      JSON.stringify({ element: null, actor })), { actor: chat.actor ?? null });
  }
  await page.goto(url);
  return { page, errors };
};

const settle = (page: Page) => page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");

const calls = (page: Page) => page.evaluate("window.barFixture.calls");

/** The question stays reachable in the bar above its chat input and inside its frame, including when its content scrolls. */
const assertBar = async (chat: Locator, frame: Locator) => {
  const geometry = await chat.evaluate((element, frameElement) => {
    const bar = element.querySelector("[data-chat=bar]")!;
    const content = bar.querySelector("[data-bar=content]")!;
    const input = element.querySelector("[data-chat=composer] textarea")!;
    return {
      bar: bar.getBoundingClientRect().toJSON(), input: input.getBoundingClientRect().toJSON(), frame: frameElement!.getBoundingClientRect().toJSON(),
      scrollHeight: content.scrollHeight, clientHeight: content.clientHeight,
      inComposer: element.querySelector("[data-chat=composer]")!.contains(bar),
      options: [...bar.querySelectorAll("[data-bar=panel]:not([hidden]) input[type=radio]")].map((option) => option.getAttribute("aria-label")),
      transcript: element.querySelector("[data-quassel-transcript]")!.textContent,
    };
  }, await frame.elementHandle());
  const layout = JSON.stringify({ bar: geometry.bar, input: geometry.input, frame: geometry.frame, scrollHeight: geometry.scrollHeight, clientHeight: geometry.clientHeight });
  assert.ok(geometry.inComposer, "The bar belongs to the composer of this chat.");
  assert.deepEqual(geometry.options, ["3 days", "14 days", "30 days"]);
  assert.doesNotMatch(geometry.transcript ?? "", /Which review period applies/, "An open question is not repeated in the transcript.");
  if (geometry.scrollHeight > geometry.clientHeight + 1) {
    const reachable = await chat.locator("[data-chat=bar] [data-bar=content]").evaluate((content) => {
      const previous = content.scrollTop;
      content.scrollTop = content.scrollHeight;
      const option = content.querySelectorAll("[data-bar=panel]:not([hidden]) [data-question=option]")[2].getBoundingClientRect();
      const bounds = content.getBoundingClientRect();
      const result = content.scrollTop > 0 && option.top >= bounds.top - 1 && option.bottom <= bounds.bottom + 1;
      content.scrollTop = previous;
      return result;
    });
    assert.equal(reachable, true, `Scrolling reaches the last option: ${layout}`);
  }
  assert.ok(geometry.bar.bottom <= geometry.input.top + 1, `The bar sits on the input: ${layout}`);
  assert.ok(geometry.bar.top >= geometry.frame.top - 0.5 && geometry.input.bottom <= geometry.frame.bottom + 0.5, `Bar and input stay inside their frame: ${layout}`);
};

const entryLabels = (bar: Locator) => bar.locator("[data-bar=entry] [data-bar=label]").allTextContents();

test("an open question in an actor chat is answered in the bar at its input and afterwards stays as a receipt in the transcript", browserOnly, async (context) => {
  const url = await buildFixture();
  const browser = await launch(context);
  const { page, errors } = await open(browser, `${url}?scene=actor`, { width: 520, height: 640 });
  const panel = page.locator("[data-fixture=actor]");
  const bar = panel.locator("[data-chat=bar]");
  await bar.getByText("Which review period applies?").waitFor();
  await assertBar(panel, panel);
  assert.deepEqual(await entryLabels(bar), ["Question", "To-do"], "The question waits first, the to-do list follows.");
  assert.equal(await bar.getAttribute("data-attention"), "true");
  assert.equal(await bar.locator("[data-bar=entry]").first().getAttribute("aria-expanded"), "true", "The waiting question opens itself.");
  assert.equal(await bar.locator("[data-bar=entry]").nth(1).getAttribute("aria-expanded"), "false");
  assert.equal(await panel.locator("textarea").isDisabled(), false);
  await bar.getByRole("radio", { name: "3 days" }).press("ArrowDown");
  const period = bar.getByRole("radio", { name: "14 days" });
  assert.ok(await period.isChecked());
  assert.deepEqual(await calls(page), [], "Arrow keys only move the selection.");
  await period.press("Space");
  assert.deepEqual(await calls(page), [], "Choosing an option only selects it.");
  await period.press("3");
  assert.ok(await bar.getByRole("radio", { name: "30 days" }).isChecked(), "A digit picks the option of that number.");
  await panel.locator("textarea").press("1");
  assert.equal(await panel.locator("textarea").inputValue(), "1", "A digit typed in the input stays a character.");
  assert.ok(await bar.getByRole("radio", { name: "30 days" }).isChecked(), "A digit typed in the input picks nothing.");
  await bar.getByRole("radio", { name: "14 days" }).check();
  await bar.getByRole("button", { name: "Submit" }).click();
  assert.deepEqual(await calls(page), [["ragents.ask.answer", { runId: "bar", actionId: "review-window", answers: [{ selected: ["14 days"] }] }]],
    "Submit answers the question with the chosen option.");
  await page.evaluate("window.barFixture.resolve()");
  await settle(page);
  assert.deepEqual(await entryLabels(bar), ["To-do"], "The answered question leaves the bar.");
  assert.equal(await bar.getAttribute("data-attention"), "false");
  assert.match(await panel.locator("[data-quassel-transcript]").textContent() ?? "", /Which review period applies\?14 days/);
  assert.equal(await panel.locator("[data-quassel-transcript] [data-question=answered]").count(), 1);
  const end = await panel.locator("[data-quassel-transcript]").evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
  assert.ok(end < 2, `The transcript stays at its end when the bar changes: ${end}`);
  assert.deepEqual(errors, []);

  const reader = await open(browser, `${url}?scene=actor&access=read`, { width: 520, height: 640 });
  const readerPanel = reader.page.locator("[data-fixture=actor]");
  const readerBar = readerPanel.locator("[data-chat=bar]");
  await readerBar.getByText("Which review period applies?").waitFor();
  await readerBar.getByText("View only").waitFor();
  assert.deepEqual(await readerBar.locator("[data-bar=panel]:not([hidden]) li").allTextContents(), ["3 days", "14 days", "30 days"]);
  assert.equal(await readerBar.locator("[data-bar=panel]:not([hidden]) button, [data-bar=panel]:not([hidden]) input").count(), 0, "Read access shows the question without controls.");
  assert.equal(await readerPanel.locator("textarea").isDisabled(), true);
  assert.deepEqual(reader.errors, []);
});

test("several questions of one call share one submit with tabs, descriptions, multiple choice, and free answers", browserOnly, async (context) => {
  const url = await buildFixture();
  const browser = await launch(context);
  const { page, errors } = await open(browser, `${url}?scene=actor&questions=several`, { width: 520, height: 900 });
  const panel = page.locator("[data-fixture=actor]");
  const bar = panel.locator("[data-chat=bar]");
  await bar.getByRole("tab", { name: "Reviewer" }).waitFor();
  assert.deepEqual(await bar.getByRole("tab").allTextContents(), ["Period", "Checks", "Reviewer"]);
  assert.equal(await bar.getByRole("tab", { selected: true }).textContent(), "Period");
  assert.equal(await bar.locator("[data-bar=entry]").first().locator("[data-bar=count]").textContent(), "3", "The count names the questions of the call.");
  const next = bar.getByRole("button", { name: "Next" });
  assert.equal(await next.isDisabled(), true, "Next waits for an answer to the question.");
  assert.equal(await bar.getByText("Review within 3 days").isVisible(), true, "Options show their description.");
  assert.equal(await bar.getByText("Unit tests").isVisible(), false, "Only the question of the open tab shows.");
  await bar.getByRole("radio", { name: "14 days" }).click();
  assert.equal(await bar.getByRole("tab", { name: "Period" }).locator("[aria-label=Answered]").count(), 1, "An answered question marks its tab.");
  await page.keyboard.press("2");
  assert.ok(await bar.getByRole("radio", { name: /^14 days/ }).isChecked(), "A digit picks the option of that number.");
  await page.keyboard.press("1");
  assert.ok(await bar.getByRole("radio", { name: /^3 days/ }).isChecked());
  await bar.getByRole("radio", { name: /^14 days/ }).click();
  await next.click();
  assert.equal(await bar.getByRole("tab", { selected: true }).textContent(), "Checks");
  await bar.getByRole("checkbox", { name: "lint" }).click();
  await bar.getByRole("checkbox", { name: "build" }).click();
  await bar.getByRole("checkbox", { name: "tests" }).click();
  await bar.getByRole("checkbox", { name: "build" }).click();
  await page.keyboard.press("1");
  assert.equal(await bar.getByRole("checkbox", { checked: true }).count(), 2, "Digits leave multiple choice alone.");
  await bar.getByRole("tab", { name: "Checks" }).press("ArrowRight");
  assert.equal(await bar.getByRole("tab", { selected: true }).textContent(), "Reviewer");
  assert.equal(await bar.getByRole("button", { name: "Submit" }).isDisabled(), true, "Submit waits for an answer to every question.");
  await bar.getByRole("radio", { name: "Domain lead" }).click();
  await bar.getByRole("textbox", { name: "Free answer: Reviewer" }).fill("Someone from QA");
  assert.equal(await bar.getByRole("textbox", { name: "Free answer: Reviewer" }).getAttribute("data-slot"), "input", "The free answer is the shared text field.");
  assert.equal(await bar.getByRole("radio", { checked: true }).count(), 0, "A free answer replaces the chosen option.");
  assert.deepEqual(await calls(page), [], "Choosing does not answer yet.");
  await bar.getByRole("textbox", { name: "Free answer: Reviewer" }).press("Enter");
  assert.deepEqual(await calls(page), [["ragents.ask.answer", { runId: "bar", actionId: "review-window",
    answers: [{ selected: ["14 days"] }, { selected: ["lint", "tests"] }, { text: "Someone from QA" }] }]]);
  await page.evaluate("window.barFixture.resolve()");
  await settle(page);
  const transcript = panel.locator("[data-quassel-transcript]");
  assert.deepEqual(await transcript.locator("[data-question=answered]").allTextContents(), ["14 days", "lint, tests", "Someone from QA"]);
  assert.deepEqual(errors, []);
});

test("entries share the row, the rest goes behind + N, Escape closes and the open entry keeps its place", browserOnly, async (context) => {
  const url = await buildFixture();
  const browser = await launch(context);
  for (const width of [620, 400]) {
    const { page, errors } = await open(browser, `${url}?scene=actor&entries=many`, { width, height: 760 });
    const panel = page.locator("[data-fixture=actor]");
    const bar = panel.locator("[data-chat=bar]");
    await bar.locator("[data-bar=entry]").first().waitFor();
    const shown = await bar.locator("[data-bar=entry]").count();
    const more = bar.locator("[data-bar=more]");
    assert.ok(shown >= 1 && shown < 5, `Not every entry fits at ${width} px: ${shown}`);
    assert.equal(await more.textContent(), `+ ${5 - shown}`);
    const widths = await bar.locator("[data-bar=entry]").evaluateAll((entries) => entries.map((entry) => Math.round(entry.getBoundingClientRect().width)));
    assert.ok(Math.max(...widths) - Math.min(...widths) <= 1, `Entries are equally wide: ${widths}`);
    const row = await bar.locator("[data-bar=row]").evaluate((element) => element.getBoundingClientRect().height);
    assert.equal(row, 32);
    const frame = await bar.evaluate((element) => {
      const input = element.parentElement!.nextElementSibling!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const moreBox = element.querySelector("[data-bar=more]")!.getBoundingClientRect();
      return { left: box.left - input.left, right: input.right - box.right, gap: input.top - box.bottom, moreWidth: moreBox.width, moreHeight: moreBox.height };
    });
    assert.deepEqual([frame.left, frame.right], [8, 8], `The frame is inset 8 px from the composer at ${width} px.`);
    assert.ok(Math.abs(frame.gap) <= 1, `The frame joins the composer edge: ${frame.gap}`);
    assert.ok(frame.moreWidth >= 40 && frame.moreHeight === 32, `+ N keeps one line: ${frame.moreWidth}x${frame.moreHeight}`);
    await more.click();
    const hidden = bar.locator("[data-bar=list-entry]");
    assert.equal(await hidden.count(), 5 - shown);
    await hidden.last().click();
    assert.equal(await more.getAttribute("data-selected"), "true", "The hidden open entry marks + N.");
    await page.keyboard.press("Escape");
    assert.equal(await bar.locator("[data-bar=content]").isHidden(), true, "Escape closes the content.");
    await bar.getByRole("button", { name: "Expand" }).click();
    assert.equal(await bar.locator("[data-bar=entry][aria-expanded=true]").count(), 1, "At most one entry is open.");
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test("the run panel keeps questions at the selected addressee input and retains drafts across apps and actors", browserOnly, async (context) => {
  const url = await buildFixture();
  const browser = await launch(context);
  for (const width of [600, 1200]) {
    const { page, errors } = await open(browser, url, { width, height: 850 });
    const chat = page.locator("section[aria-label=Chat]");
    const active = () => chat.locator("[data-chat=panel]:visible");
    await active().locator("[data-chat=bar]").getByText("Which review period applies?").waitFor();
    await assertBar(active(), chat);
    await active().locator("textarea").fill("Coordinator draft");
    await page.getByRole("tab", { name: "Stage", exact: true }).click();
    await page.getByRole("button", { name: "Operate mini-app" }).waitFor();
    assert.equal(await chat.isVisible(), true, "Placed Chat and Stage windows remain visible at both widths.");
    await page.getByRole("textbox", { name: "App draft" }).fill("App input");
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    assert.equal(await active().locator("textarea").inputValue(), "Coordinator draft");
    await page.locator('button[aria-label^="Addressee: @coordinator"]:visible').click();
    await page.getByRole("dialog", { name: "Addressee" }).locator('button[data-actor-handle="reviewer"]').click();
    await active().getByRole("textbox", { name: "Message to @reviewer ...", exact: true }).fill("Reviewer draft");
    await assertBar(active(), chat);
    await page.locator('button[aria-label^="Addressee: @reviewer"]:visible').click();
    await page.getByRole("dialog", { name: "Addressee" }).locator('button[data-actor-handle="coordinator"]').click();
    assert.equal(await active().locator("textarea").inputValue(), "Coordinator draft");
    await page.locator('button[aria-label^="Addressee: @coordinator"]:visible').click();
    await page.getByRole("dialog", { name: "Addressee" }).locator('button[data-actor-handle="reviewer"]').click();
    assert.equal(await active().locator("textarea").inputValue(), "Reviewer draft");
    await active().locator("textarea").press("Enter");
    assert.ok((await page.evaluate(() => window.barFixture.calls)).some((entry) => entry[1].actorId === "worker" && entry[1].text === "Reviewer draft"));
    await active().locator("[data-chat=bar]").getByRole("radio", { name: "14 days" }).click();
    await active().locator("[data-chat=bar]").getByRole("button", { name: "Submit" }).click();
    assert.ok((await page.evaluate(() => window.barFixture.calls)).some((entry) => entry[0] === "ragents.ask.answer" && entry[1].actionId === "review-window"));
    await page.getByRole("tab", { name: "Stage", exact: true }).click();
    assert.equal(await page.getByRole("textbox", { name: "App draft" }).inputValue(), "App input");
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    await page.evaluate(() => window.barFixture.resolve());
    await settle(page);
    assert.equal(await active().locator("[data-quassel-transcript] [data-question=answered]").count(), 1);
    assert.deepEqual(errors, []);
  }
});

test("the primary chat dismisses a waiting question through the X of its entry", browserOnly, async (context) => {
  const url = await buildFixture();
  const browser = await launch(context);
  const { page, errors } = await open(browser, url, { width: 620, height: 760 });
  const chat = page.locator("section[aria-label=Chat]");
  const bar = chat.locator("[data-chat=bar]:visible");
  await bar.getByText("Which review period applies?").waitFor();
  await bar.getByRole("button", { name: "Dismiss" }).click();
  assert.deepEqual(await calls(page), [["dismiss", { actionId: "review-window" }]]);
  assert.deepEqual(errors, []);
});

test("the owner continues the run in a folder of the window: one folder is named, several are chosen, an error stays and a retry repeats the command", browserOnly, async (context) => {
  const url = await buildFixture();
  const single = "/home/user/projects/invoice-service";
  const folders = [single, "/home/user/projects/customer-portal-frontend/packages/accounting", "/home/user/projects/shared"];
  const screenshots = process.env.RAGENTS_SCREENSHOT_DIR;
  const method = "ragents.workspace.continueRun";
  for (const engine of ["chromium", "webkit"] as const) {
    const browser = await launch(context, engine);
    for (const width of [360, 760]) {
      const scene = async (query: string) => {
        const { page, errors } = await open(browser, `${url}?scene=chat&status=approved&${query}`, { width, height: 640 });
        const bar = page.locator("section[aria-label=Chat] [data-chat=bar]:visible");
        await bar.locator("[data-bar=entry]").first().waitFor();
        const shoot = async (name: string) => {
          if (!screenshots) return;
          for (const theme of ["dark", "light"]) {
            await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
            await page.waitForTimeout(400);
            await page.screenshot({ path: `${screenshots}/${engine}-${width}-${name}-${theme}.png` });
          }
        };
        const label = "Continue in this folder";
        const entry = bar.locator("[data-bar=entry]").filter({ hasText: label });
        await shoot(`closed-${!query.startsWith("idle") ? "working" : query.includes(",") ? "several" : "one"}`);
        if (!await entry.count()) await bar.locator("[data-bar=more]").click();
        await (await entry.count() ? entry : bar.locator("[data-bar=list-entry]").filter({ hasText: label })).click();
        const confirm = bar.getByRole("button", { name: "Continue in a copy" });
        await confirm.waitFor();
        const contained = () => bar.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return [...element.querySelectorAll("[data-bar=panel]:not([hidden]) :not([aria-hidden=true])")].filter((child) => {
            const box = child.getBoundingClientRect();
            return box.width > 0 && (box.left < bounds.left - 1 || box.right > bounds.right + 1);
          }).map((child) => child.outerHTML.slice(0, 200));
        });
        assert.deepEqual(await contained(), [], `The content stays inside the bar at ${width} px in ${engine}.`);
        return { page, errors, bar, confirm, shoot };
      };

      const one = await scene(`idle=1&folders=${single}`);
      await one.bar.getByText(single, { exact: true }).waitFor();
      assert.equal(await one.bar.getByRole("combobox").count(), 0, "One folder needs no choice.");
      await one.shoot("one-folder");
      await one.page.evaluate(([id]) => { window.barFixture.answers[id] = ["The workstation Notebook is not connected.", { runId: "copy" }]; }, [method] as const);
      await one.confirm.click();
      await one.bar.getByRole("alert").getByText("The workstation Notebook is not connected.").waitFor();
      await one.shoot("error");
      await one.confirm.click();
      await one.page.waitForFunction(() => window.barFixture.calls.some(([name]) => name === "open"));
      const requests = await calls(one.page) as Array<[string, Record<string, unknown>]>;
      assert.deepEqual(requests.map(([name]) => name), [method, method, "open"]);
      assert.deepEqual(requests[0][1], { runId: "bar", commandId: requests[0][1].commandId, client: "vscode-1", path: single });
      assert.deepEqual(requests[1][1], requests[0][1], "The retry repeats the same command.");
      assert.deepEqual(requests[2][1], { runId: "copy" });
      assert.deepEqual(one.errors, []);

      const several = await scene(`idle=1&folders=${folders.join(",")}`);
      await several.shoot("several-folders");
      await several.bar.getByRole("combobox", { name: "Folder" }).click();
      const option = several.page.getByRole("option", { name: folders[1] });
      await option.waitFor();
      assert.ok(await option.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), "A long path wraps instead of losing its end.");
      await several.shoot("choice");
      await option.click();
      await several.bar.getByText(folders[1], { exact: true }).waitFor();
      await several.page.evaluate(([id]) => { window.barFixture.answers[id] = [{ runId: "copy" }]; }, [method] as const);
      await several.confirm.click();
      await several.page.waitForFunction(() => window.barFixture.calls.length > 1);
      assert.equal((await calls(several.page) as Array<[string, Record<string, unknown>]>)[0][1].path, folders[1]);
      assert.deepEqual(several.errors, []);

      const busy = await scene(`folders=${single}`);
      assert.equal(await busy.confirm.isDisabled(), true);
      await busy.bar.getByText("The run is working. Wait until it is idle or stop it.").waitFor();
      await busy.shoot("working");
      assert.deepEqual(busy.errors, []);
      await Promise.all([one, several, busy].map(({ page }) => page.close()));
    }
  }
});
