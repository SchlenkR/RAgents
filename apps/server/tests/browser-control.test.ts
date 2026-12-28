import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { BROWSER_OPERATIONS, DEFAULT_VIEWPORT } from "../../../packages/browser/src/contract.ts";
import { commands, parseCommand } from "../../../scripts/browser-control/commands.ts";
import { LAUNCHER, folderOf } from "../../../scripts/browser-control/session.ts";

const inputOf = (verb: string, ...args: string[]): unknown => {
  const { command, call } = parseCommand("demo", verb, args, "/work");
  return command.input(call);
};

test("a command line becomes the same input a browser tool takes", () => {
  assert.deepEqual(inputOf("open", "http://localhost", "--width", "1600", "--visible"), { url: "http://localhost", viewport: { width: 1600, height: DEFAULT_VIEWPORT.height }, visible: true });
  assert.deepEqual(inputOf("act", "wheel", "--at", "500,400", "--amount", "-2", "--caption", "It turns.", "--per-second", "4"),
    { do: "wheel", at: [500, 400], amount: -2, caption: "It turns.", show: true, look: { perSecond: 4 } });
  assert.deepEqual(inputOf("act", "click", "--role", "button", "--name", "Save"), { do: "click", target: { role: "button", name: "Save" } });
  assert.deepEqual(inputOf("act", "wait", "--seconds", "1"), { do: "wait", seconds: 1 });
  assert.deepEqual(inputOf("compare", "2.5", "--region", "0,0,500,500"), { time: 2.5, region: [0, 0, 500, 500] });
  assert.deepEqual(inputOf("type", "Ada", "--label", "Name", "--submit"), { target: { label: "Name" }, text: "Ada", submit: true });
  assert.deepEqual(inputOf("select", "a", "b", "--test-id", "sizes"), { target: { testId: "sizes" }, values: ["a", "b"] });
  assert.deepEqual(inputOf("drag", "--from-text", "Card", "--to-css", "#bin", "--to-at", "5,6"), { startTarget: { text: "Card" }, endTarget: { css: "#bin" }, endPosition: { x: 5, y: 6 } });
  assert.deepEqual(inputOf("check", "--text", "Done", "--no-errors"), { text: "Done", noErrors: true });
  assert.deepEqual(inputOf("check", "--role", "row", "--count", "3"), { target: { role: "row" }, count: 3 });
});

test("a wrong command line names what is wrong", () => {
  assert.throws(() => inputOf("fly"), /Unknown command fly/);
  assert.throws(() => inputOf("toString"), /Unknown command toString/);
  assert.throws(() => inputOf("open"), /Usage: browser-control <name> open/);
  assert.throws(() => inputOf("act", "wheel", "--amount", "much"), /--amount needs a number, not "much"/);
  assert.throws(() => inputOf("act", "wheel", "--at", "5,"), /--at needs a number, not ""/);
  assert.throws(() => inputOf("snapshot", "--deep"), /--deep/);
});

test("every browser operation except the state has a command", () => {
  const operations = new Set(Object.values(commands).map(({ operation }) => operation));
  assert.deepEqual(Object.values(BROWSER_OPERATIONS).filter((operation) => !operations.has(operation)), [BROWSER_OPERATIONS.state]);
});

const page = `<!doctype html><html lang="en"><head><title>Desk</title><link rel="icon" href="data:,"></head><body style="margin:0;font:20px sans-serif">
<label>Name <input id="name"></label><label>Size <select><option>small</option><option>large</option></select></label><button>Save</button>
<p role="status">idle</p><div id="card" draggable="true" style="width:120px;height:60px;background:#c33">Card</div><div id="bin" style="width:200px;height:120px;background:#ccd">Bin</div>
<script>
const say = (text) => { document.querySelector("[role=status]").textContent = text; };
document.querySelector("#name").onkeydown = (event) => { if (event.key === "Enter") say("entered " + event.target.value); };
document.querySelector("select").onchange = (event) => say("size " + event.target.value);
document.querySelector("button").onclick = () => fetch("/").then(() => say("saved"), () => say("no connection"));
document.querySelector("#bin").ondragover = (event) => event.preventDefault();
document.querySelector("#bin").ondrop = () => say("dropped");
addEventListener("keydown", (event) => { if (event.key === "Escape") say("escaped"); });
addEventListener("resize", () => say("width " + innerWidth));
</script></body></html>`;

interface Outcome {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

const desk = async (t: TestContext) => {
  const server = createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(page));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const folder = await mkdtemp(path.join(tmpdir(), "browser-control-test-"));
  const names: string[] = [];
  const control = (...args: string[]): Promise<Outcome> => new Promise((resolve) => {
    execFile(process.execPath, [LAUNCHER, ...args], { cwd: folder }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out: out.trim(), err: err.trim() }));
  });
  t.after(async () => {
    await Promise.all(names.filter((name) => existsSync(folderOf(name))).map((name) => control(name, "close")));
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true });
  });
  return {
    folder,
    control,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    nameOf: (purpose: string) => { const name = `test-${process.pid}-${purpose}`; names.push(name); return name; },
    works: async (...args: string[]): Promise<string> => {
      const outcome = await control(...args);
      assert.equal(outcome.code, 0, `${args.join(" ")}: ${outcome.err}`);
      return outcome.out;
    },
    fails: async (reason: RegExp, ...args: string[]): Promise<void> => {
      const outcome = await control(...args);
      assert.equal(outcome.code, 1, `${args.join(" ")} should fail: ${outcome.out}`);
      assert.match(outcome.err, reason);
    },
  };
};

const real = { skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 90_000 };

test("separate commands operate one browser from open to close", real, async (t) => {
  const { folder, control, address, nameOf, works, fails } = await desk(t);
  const name = nameOf("desk");
  assert.match(await works(name, "open", address, "--disconnectable"), /^Desk - http/);
  await works(name, "type", "Ada", "--label", "Name", "--submit");
  await works(name, "check", "--text", "entered Ada", "--no-errors");
  await works(name, "select", "large", "--role", "combobox");
  await works(name, "check", "--text", "size large");
  await works(name, "click", "--role", "button", "--name", "Save");
  await works(name, "check", "--text", "saved");
  await works(name, "network", "offline");
  await works(name, "click", "--role", "button");
  await works(name, "check", "--text", "no connection");
  await works(name, "network", "online");
  await works(name, "drag", "--from-css", "#card", "--to-css", "#bin");
  await works(name, "check", "--text", "dropped");
  await works(name, "key", "Escape");
  await works(name, "check", "--text", "escaped");
  await works(name, "resize", "900", "600");
  await works(name, "check", "--text", "width 900");
  await fails(/0 matches/, name, "check", "--text", "never there");

  await fails(/either at or target/, name, "act", "click", "--role", "button", "--at", "5,5");
  await fails(/0 matches/, name, "act", "click", "--role", "link");
  await works(name, "act", "click", "--role", "button", "--name", "Save");
  await works(name, "check", "--text", "saved");
  const acted = await works(name, "act", "key", "--key", "Escape", "--caption", "Escape is pressed.");
  const pictures = acted.split("\n").flatMap((line) => /^(.+\.jpg) - .+$/.exec(line)?.[1] ?? []);
  assert.ok(pictures.length > 0, acted);
  for (const picture of pictures) assert.ok((await stat(picture)).size > 1000);
  assert.match(await works(name, "compare", "0"), /\.jpg - /);
  await works(name, "screenshot", "desk.png");
  assert.equal((await readFile(path.join(folder, "desk.png"))).subarray(1, 4).toString(), "PNG");
  assert.match(await works(name, "video", "desk.webm"), /desk\.webm: [\d.]+ seconds, 1 action$/);
  assert.ok((await stat(path.join(folder, "desk.webm"))).size > 1000);

  await works(name, "goto", `${address}other`);
  assert.match(await works("list"), new RegExp(`^${name}  ${address}other$`, "m"));
  assert.equal(await works(name, "close"), `Closed ${name}.`);
  assert.equal(existsSync(folderOf(name)), false);
  assert.ok(existsSync(path.join(folder, "desk.webm")), "saved files outlive the browser");
  assert.doesNotMatch((await control("list")).out, new RegExp(name));
});

test("a name means one browser and is free again after an end of any kind", real, async (t) => {
  const { address, nameOf, control, works, fails } = await desk(t);
  const [twin, other, broken] = [nameOf("twin"), nameOf("other"), nameOf("broken")];
  await fails(/No browser .* is open\. Open it with/, twin, "snapshot");
  const both = await Promise.all([control(twin, "open", address), control(twin, "open", address), control(other, "open", address)]);
  assert.deepEqual(both.slice(0, 2).map(({ code }) => code).sort(), [0, 1], "two opens of one name at once give one browser");
  assert.equal(both[2]!.code, 0, both[2]!.err);
  await fails(/already open/, twin, "open", address);
  await works(twin, "goto", `${address}twin`);
  assert.match(await works(other, "snapshot"), new RegExp(`${address}\n`), "the browsers are independent");

  process.kill(Number(await readFile(path.join(folderOf(twin), "pid"), "utf8")), "SIGKILL");
  await fails(/No browser .* is open/, twin, "snapshot");
  await works(twin, "open", address);

  await fails(/net::ERR_/, broken, "open", "http://127.0.0.1:9/");
  assert.equal(existsSync(folderOf(broken)), false, "a browser without its first page does not stay open");
});
