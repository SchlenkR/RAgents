import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentContributionContext, ToolResultPart, ToolScope } from "@ragents/engine";
import { WorkspaceOperationExecutor, executorMachine, sandboxToolsModule, workspaceProcessContext } from "@ragents/workspace-executor";
import type { BrowserAct, BrowserRegion } from "../../../packages/browser/src/contract.ts";
import { pickFrames, sampleFrames } from "../../../packages/browser/src/film.ts";
import { browserModule } from "../../../plugins/ragents.browser/executor/module.ts";
import { RunBrowser } from "../../../plugins/ragents.browser/server/browser.ts";
import { createBrowserFunctions, createBrowserImageContribution } from "../../../plugins/ragents.browser/server/tools.ts";
import { hostRoot } from "../src/host-version.ts";
import { stubBrowser } from "./browser-stub.ts";

const fixture = `<!doctype html><html lang="en"><head><title>Dial</title><link rel="icon" href="data:,"><style>
body{margin:0;font:20px sans-serif}#dial{position:absolute;left:400px;top:150px;width:480px;height:480px;background:#dde6f0}
#hand{position:absolute;left:230px;top:40px;width:20px;height:200px;background:#c33;transform-origin:50% 100%}
#spinner{position:absolute;left:1000px;top:200px;width:80px;height:80px;border:10px solid #ccc;border-top-color:#c33;border-radius:50%;box-sizing:border-box}
#spinner.on{animation:turn 1s linear infinite}#spinner.off{animation:turn 1s linear .4 forwards}@keyframes turn{to{transform:rotate(360deg)}}</style></head><body>
<button style="position:absolute;left:40px;top:40px;width:160px;height:60px">Load</button><p id="state" role="status" style="position:absolute;left:40px;top:120px">idle</p>
<div id="dial"><div id="hand"></div></div><div id="spinner"></div>
<script>
const state = document.querySelector("#state"); let angle = 0; let from; let clicks = 0;
const show = () => { document.querySelector("#hand").style.transform = "rotate(" + angle + "deg)"; state.textContent = "angle " + Math.round(angle) + ", clicks " + clicks; };
document.querySelector("button").onclick = async () => { clicks += 1; show(); await fetch("/slow"); document.querySelector("#spinner").classList.add("on"); };
document.querySelector("#dial").onmousedown = (event) => { from = event.clientX - angle; };
addEventListener("mousemove", (event) => { if (from !== undefined) { angle = event.clientX - from; show(); } });
addEventListener("keydown", (event) => { if (event.key === "b") { document.querySelector("#dial").style.left = "250px"; setTimeout(() => { document.querySelector("#dial").style.left = ""; }, 300); } if (event.key === "j") setTimeout(() => { angle += 40; show(); }, 1000); if (event.key === "s") document.querySelector("#spinner").className = "off"; });
addEventListener("mouseup", () => { from = undefined; });
document.querySelector("#dial").onwheel = (event) => { angle += Math.sign(event.deltaY) * 10; show(); };
</script></body></html>`;

const agent: AgentContributionContext = { runId: "one", agentId: "actor", audience: "agent", workspace: "/unused" };
const scope = { caller: { runId: "one", actorId: "actor-1", turnId: "turn-1" }, signal: undefined } as unknown as ToolScope;

/** Calls a browser function like an agent does and returns what the model sees of it. */
const modelView = (browser: RunBrowser) => {
  const functions = createBrowserFunctions(browser);
  const contribution = createBrowserImageContribution(browser);
  let calls = 0;
  return async (name: string, input: object, modelReadsImages = true): Promise<{ result: unknown; content: readonly ToolResultPart[]; isError: boolean }> => {
    const toolCallId = `call-${calls += 1}`;
    const result = await functions.find((entry) => entry.name === name)!.run(scope, toolCallId, input as never);
    const replaced = await contribution.afterToolCall!(agent, { toolName: name, toolCallId, args: input, content: [], isError: false }, { signal: undefined, modelReadsImages });
    return { result, content: replaced && "content" in replaced ? replaced.content : [], isError: replaced !== undefined && "content" in replaced && replaced.isError === true };
  };
};

const act = (input: Partial<BrowserAct>) => ({ caption: "An action.", show: true, ...input });
const imagesOf = (content: readonly ToolResultPart[]) => content.filter((part) => part.type === "image");
const textOf = (content: readonly ToolResultPart[]) => content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
/** Width and height from the first frame header of a JPEG. */
const sizeOf = (part: ToolResultPart): [number, number] => {
  assert.equal(part.type, "image");
  const bytes = Buffer.from(part.type === "image" ? part.data : "", "base64");
  const header = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  return [bytes.readUInt16BE(header + 7), bytes.readUInt16BE(header + 5)];
};

/** Every picture of the whole page has the size of the window, otherwise positions and close-ups miss. */
const assertWholeWindow = (content: readonly ToolResultPart[]) => {
  assert.ok(imagesOf(content).length > 0);
  for (const image of imagesOf(content)) assert.deepEqual(sizeOf(image), [1280, 720]);
};

test("pictures keep their distance, end with the last frame and are thinned evenly", () => {
  const frames = Array.from({ length: 101 }, (_, index) => ({ time: index / 50 }));
  assert.deepEqual(pickFrames(frames, 0.5, 10).map(({ time }) => time), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(pickFrames(frames.slice(0, 80), 0.5, 10).map(({ time }) => time), [0, 0.5, 1, 1.58]);
  assert.deepEqual(pickFrames(frames.slice(0, 90), 0.5, 10).map(({ time }) => time), [0, 0.5, 1, 1.5, 1.78]);
  assert.deepEqual(pickFrames(frames, 0.25, 5).map(({ time }) => time), [0, 0.52, 1.04, 1.56, 2]);
  assert.deepEqual(pickFrames([{ time: 3 }], 0.5, 4), [{ time: 3 }]);
});

test("a close look samples evenly to the end and repeats a picture while nothing changes", () => {
  const frames = [{ time: 1, file: "a" }, { time: 1.2, file: "b" }, { time: 1.3, file: "c" }];
  assert.deepEqual(sampleFrames(frames, 1, 2, 4, 24), [{ time: 1, file: "a" }, { time: 1.25, file: "b" }, { time: 1.5, file: "c" }, { time: 1.75, file: "c" }, { time: 2, file: "c" }]);
  assert.deepEqual(sampleFrames(frames, 1, 2, 10, 3).map(({ time }) => time), [1, 1.5, 2]);
  assert.deepEqual(sampleFrames(frames, 0.9, 1, 4, 24), [{ time: 1, file: "a" }]);
});

test("the executor refuses incomplete actions and the server a video without a known ending", async (t) => {
  const executor = new WorkspaceOperationExecutor({
    contextFor: async (runId) => workspaceProcessContext({ runId, cwd: tmpdir(), root: tmpdir(), home: { home: tmpdir() }, logDirectory: tmpdir(), hostRoot: undefined }),
    modules: [sandboxToolsModule, browserModule(executorMachine("/unused"), { launch: stubBrowser({}).launch })],
  });
  const browser = new RunBrowser({ sandbox: executor, filesFor: async () => tmpdir() });
  t.after(async () => { await browser.shutdown(); await executor.shutdown(); });
  const refused: [Partial<BrowserAct>, RegExp][] = [
    [{ do: "click" }, /needs at as 2 numbers from 0 to 1000/],
    [{ do: "click", at: [1200, 10] }, /needs at as 2 numbers/],
    [{ do: "wheel", amount: 0 }, /other than 0/],
    [{ do: "type" }, /needs text/],
    [{ do: "key" }, /needs key/],
    [{ do: "wait", seconds: 60 }, /needs seconds as a number from 0 to 5/],
    [{ do: "click", at: [10, 10], look: { perSecond: 30 } }, /needs perSecond as a number from 0.5 to 10/],
    [{ do: "click", at: [10, 10], look: { perSecond: 4, region: [500, 0, 100, 100] } }, /right > left/],
  ];
  for (const [input, message] of refused) await assert.rejects(browser.operate("one", act(input) as BrowserAct), message);
  await assert.rejects(browser.saveVideo("one", "tour.avi"), /ends in \.mp4 or \.webm/);
});

test("a model operates a page by mouse, sees pictures of it and saves the shown actions as a video", { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000 }, async (t) => {
  const server = createServer((request, response) => {
    if (request.url === "/slow") { setTimeout(() => response.end("ready"), 900); return; }
    response.setHeader("Content-Type", "text/html");
    response.end(fixture);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const directory = await mkdtemp(path.join(tmpdir(), "ragents-film-test-"));
  await mkdir(path.join(directory, "one"));
  const executor = new WorkspaceOperationExecutor({
    contextFor: async (runId) => workspaceProcessContext({
      runId, cwd: tmpdir(), root: tmpdir(), home: { home: tmpdir() }, logDirectory: tmpdir(), hostRoot: hostRoot(),
      additionalRoots: [{ directory: path.join(directory, runId), alias: "@documents" }],
    }),
    modules: [sandboxToolsModule, browserModule(executorMachine("/unused"), {})],
  });
  const browser = new RunBrowser({ sandbox: executor, filesFor: async (runId) => path.join(directory, runId) });
  const filmFolders = async () => (await readdir(tmpdir())).filter((name) => /^ragents-film-[^t]/.test(name));
  const before = await filmFolders();
  t.after(async () => {
    await browser.shutdown();
    await executor.shutdown();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const call = modelView(browser);
  const check = (text: string) => browser.check("one", { target: { role: "status" }, text });
  await call("browser_navigate", { url: `http://127.0.0.1:${address.port}/` });
  await browser.resize("one", { width: 1280, height: 720 });

  const loaded = await call("browser_operate", act({ do: "click", target: { role: "button", name: "Load" }, caption: "Load starts the loading animation." }));
  await check("angle 0, clicks 1");
  await browser.check("one", { target: { css: "#spinner.on" } });
  assert.ok(imagesOf(loaded.content).length >= 1 && imagesOf(loaded.content).length <= 4);
  assertWholeWindow(loaded.content);

  const watched = await call("browser_operate", act({ do: "wait", seconds: 1.5, show: false, look: { perSecond: 8, region: [770, 260, 860, 410] } }));
  assert.equal(imagesOf(watched.content).length, 2, "one sheet with the series and the whole page");
  assert.match(textOf(watched.content), /read row by row/);
  assertWholeWindow(watched.content.slice(-1));

  await call("browser_operate", act({ do: "key", key: "s", show: false }));
  const stopped = await call("browser_operate", act({ do: "wait", seconds: 2, show: false, look: { perSecond: 6, region: [770, 260, 860, 410] } }));
  const [, from, to] = /^([\d.]+) s to ([\d.]+) s/m.exec(textOf(stopped.content))!;
  assert.ok(Number(to) - Number(from) > 1.9, "the series reaches the end although nothing moves any more");
  assert.deepEqual([watched, stopped].map(({ content }) => /unchanged in \d+ of \d+/.exec(textOf(content))?.[0].startsWith("unchanged in 0 ")), [true, false], "a turning spinner changes in every picture, a stopped one does not");

  assert.deepEqual((await call("browser_operate", act({ do: "press", at: [450, 500], caption: "The mouse button is held on the dial." }))).result, { changed: true, held: true });
  await assert.rejects(browser.operate("one", act({ do: "press", at: [450, 500] }) as BrowserAct), /already held/);
  const turned = await call("browser_operate", act({ do: "move", at: [520.3125, 500], caption: "The dial turns with the mouse." }));
  assert.match(textOf(turned.content), /The left button is held\./);
  assertWholeWindow(turned.content);
  await check("angle 90, clicks 1");
  await call("browser_operate", act({ do: "release", show: false }));
  await assert.rejects(browser.operate("one", act({ do: "release" }) as BrowserAct), /not held/);
  await call("browser_operate", act({ do: "wheel", amount: 3, caption: "The mouse wheel turns it back." }));
  await check("angle 60, clicks 1");

  const compared = await call("browser_compare", { time: 0.5, region: [300, 200, 700, 880] });
  assert.equal(imagesOf(compared.content).length, 1);
  assert.match(textOf(compared.content), /right now, [\d.]+ s: different by pixel\.$/m);
  const dial: BrowserRegion = [300, 200, 700, 880];
  assert.match(textOf((await call("browser_compare", { time: 0.5, against: 0.6, region: dial })).content), /: identical by pixel\.$/m);
  assert.doesNotMatch(textOf(turned.content), /in between/, "a turn that stays is no detour");
  const jumped = await call("browser_operate", act({ do: "key", key: "b", show: false }));
  assert.match(textOf(jumped.content), /The page looked different in between and then as before \([\d.]+ s to [\d.]+ s\)/);
  await call("browser_operate", act({ do: "key", key: "j", show: false }));
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  assert.match(textOf((await call("browser_compare", { time: 0.5, region: dial })).content), /The page changed by itself after [\d.]+ s, without an action\./);
  const blind = await call("browser_operate", act({ do: "hover", at: [500, 500], show: false }), false);
  assert.ok(blind.isError);
  assert.match(textOf(blind.content), /does not support images/);

  const saved = await call("browser_save_video", { filename: "@documents/tour.mp4" });
  assert.match(String(saved.result), /^Saved a video of \d+ seconds with 4 actions\.$/);
  const video = await readFile(path.join(directory, "one", "tour.mp4"));
  assert.equal(video.toString("latin1", 4, 8), "ftyp");
  if (process.env.RAGENTS_FILM_SHOTS) {
    const { writeFile } = await import("node:fs/promises");
    for (const [name, { content }] of Object.entries({ loaded, watched, stopped, turned, compared, jumped })) {
      for (const [index, part] of imagesOf(content).entries()) await writeFile(path.join(process.env.RAGENTS_FILM_SHOTS, `${name}-${index}.jpg`), Buffer.from(part.type === "image" ? part.data : "", "base64"));
    }
    await writeFile(path.join(process.env.RAGENTS_FILM_SHOTS, "tour.mp4"), video);
  }

  await call("browser_operate", act({ do: "wheel", amount: 1, show: false }));
  await check("angle 90, clicks 1");
  await browser.close("one");
  assert.deepEqual(await filmFolders(), before, "closing the browser removes the pictures of the film");
});
