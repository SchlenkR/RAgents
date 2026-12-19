import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import test, { type TestContext } from "node:test";
import { announcement, assertGreetingServed, GREETING_PLUGIN, isolatedDirectory, profileSource, rpc, stopChild, writeFiles, type Announced } from "../../apps/server/tests/foreign-plugin-fixture.ts";
import type { HostBootstrap } from "../../apps/server/src/api/contracts.ts";
import { readBody } from "../../apps/server/src/plugin-support/http.ts";
import type { ActorConversations } from "../../apps/server/src/ragents/actor-chat-history.ts";
import { WORKSPACE_TOOL_TARGETS } from "../../packages/workspace-executor/src/bundled-tools.ts";
import { buildPackage, HEADLESS_PACKAGE_FOLDER, HEADLESS_PACKAGE_NAME, PACKAGE_FOLDER, PACKAGE_NAME } from "./build-package.ts";
import { buildToolsPackage } from "./tools-package.ts";

const run = (command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = process.env) => {
  const npmCli = command === "npm" && process.platform === "win32" ? windowsNpmCli(env) : undefined;
  const result = spawnSync(npmCli ? process.execPath : command, npmCli ? [npmCli, ...args] : [...args], { cwd, env, encoding: "utf8" });
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
};

const windowsNpmCli = (env: NodeJS.ProcessEnv): string => {
  const located = spawnSync("where.exe", ["npm.cmd"], { env, encoding: "utf8" });
  const cli = (located.stdout ?? "").trim().split(/\r?\n/)
    .map((shim) => path.join(path.dirname(shim), "node_modules", "npm", "bin", "npm-cli.js"))
    .find((file) => existsSync(file));
  if (!cli) throw new Error("The package test needs Node's npm installation on PATH.");
  return cli;
};

const BROKEN_PLUGIN: Readonly<Record<string, string>> = {
  "ragents-plugin.json": JSON.stringify({ id: "acme.broken" }),
  "server/index.ts": `import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
const count: number = "three";
export const plugin: PluginModule = { create: () => ({ manifest: { id: "acme.broken" }, register: () => { console.log(count); } }) };
`,
};

const assertInstalledView = (directory: string, packageRoot: string) => {
  const clientCompiler = path.join(packageRoot, "apps/server/src/plugin-support/actor-programs/client-compiler.ts");
  const appProject = path.join(packageRoot, "apps/server/src/plugin-support/actor-programs/app-project.ts");
  const actor = writeFiles(path.join(directory, "actor"), {
    "package.json": JSON.stringify({ private: true, type: "module", ragents: { title: "Example", views: [{ id: "main", client: "src/client.tsx" }] } }),
    "index.html": '<!doctype html><html><body><div id="root"></div></body></html>',
    "src/client.tsx": 'import { createRoot } from "react-dom/client"; import { Button } from "@ragents/client/ui"; createRoot(document.getElementById("root")!).render(<Button>Installed view</Button>);',
  });
  const client = run(process.execPath, ["--import", "tsx", "--input-type=module", "--eval",
    `const { ensureHostLinks } = await import(${JSON.stringify(pathToFileURL(path.join(packageRoot, "scripts/package/host-links.mjs")).href)});
ensureHostLinks(${JSON.stringify(packageRoot)});
const { prepareAppProject } = await import(${JSON.stringify(pathToFileURL(appProject).href)});
const { installClientSdk, compileClientProject } = await import(${JSON.stringify(pathToFileURL(clientCompiler).href)});
const directory = ${JSON.stringify(actor)};
const contracts = { stateSchema: { type: "object", properties: {} }, actions: [] };
await prepareAppProject(directory);
await installClientSdk(directory, contracts);
const result = await compileClientProject({ directory, entryPoint: "src/client.tsx", ...contracts });
if (!result.valid) throw new Error(JSON.stringify(result.diagnostics));
if (!result.javaScript.includes("Installed view")) throw new Error("The installed host produced no view bundle.");`], path.join(packageRoot, "apps/server"));
  assert.equal(client.code, 0, `a client view compiles from the installed package: ${client.output}`);
};

const assertHeadlessCore = async (directory: string, packageRoot: string) => {
  for (const entry of ["apps/web", "packages/ui", "plugins/ragents.ask/web", "bundles/ragents.ask/web"]) {
    assert.equal(existsSync(path.join(packageRoot, entry)), false, entry);
  }
  const start = (...args: string[]) => spawn(process.execPath, ["--import", "tsx", "src/main.ts", ...args], {
    cwd: path.join(packageRoot, "apps/server"),
    env: {
      ...process.env,
      PRODUCT_PROFILE: "core",
      PRODUCT_PROFILE_FILE: path.join(packageRoot, "ragents.config.core.ts"),
      DATA_DIR: path.join(directory, "core-data"),
      HOME: directory,
      LOCALAPPDATA: directory,
      OPENROUTER_API_KEY: "test-key",
      BIND_ADDRESS: "127.0.0.1",
      ACCESS_TOKEN: undefined,
      PLUGINS: undefined,
      RAGENTS_DEV: undefined,
      RAGENTS_STDIO: undefined,
      RAGENTS_NO_HTTP: undefined,
      RAGENTS_NO_WEB: undefined,
      RAGENTS_HOST_TARBALL: undefined,
    },
  });
  const stdio = start("--stdio");
  try {
    const errors: string[] = [];
    stdio.stderr.on("data", (chunk) => errors.push(String(chunk)));
    const exited = once(stdio, "exit");
    const lines = createInterface({ input: stdio.stdout });
    stdio.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ragents.runs.list", params: {} }) + "\n");
    const reply = await lines[Symbol.asyncIterator]().next();
    assert.ok(!reply.done, errors.join(""));
    assert.deepEqual(JSON.parse(reply.value), { jsonrpc: "2.0", id: 1, result: [] });
    stdio.stdin.end();
    assert.equal((await exited)[0], 0, errors.join(""));
  } finally {
    await stopChild(stdio);
  }
  const http = start("--port", "0");
  try {
    const host = await announcement(http, []);
    assert.deepEqual(await rpc(host, "ragents.runs.list"), []);
    const bootstrap = await rpc(host, "ragents.plugins.bootstrap") as HostBootstrap;
    assert.equal(bootstrap.headless, true);
    assert.equal(bootstrap.extensionApi, 0);
    assert.ok(bootstrap.plugins.some((plugin) => plugin.id === "ragents.actor-programs"));
    assert.ok(bootstrap.plugins.every((plugin) => !plugin.web));
    const page = await fetch(host.url, { headers: { authorization: `Bearer ${host.token}` } });
    assert.equal(page.status, 404);
    assert.match(await page.text(), /runs without the web interface/);
  } finally {
    await stopChild(http);
  }
};

const scriptedModel = async (t: TestContext) => {
  const snippets = [
    `await context.functions.actor_program_create({ name: "counter", template: "headless-counter" });
return context.functions.actor_program_activate({ name: "counter" });`,
    'return context.functions.record_text({ text: "example" });',
    `await context.functions.write({ file_path: "@actors/counter/package.json", content: JSON.stringify({
  name: "counter", private: true, type: "module",
  ragents: { title: "Counter", backend: "src/server.ts", views: [{ id: "main", client: "src/client.tsx" }] },
}) });
await context.functions.write({ file_path: "@actors/counter/src/client.tsx", content: "export default () => <div />;" });
return context.functions.actor_program_activate({ name: "counter" });`,
  ];
  const results: string[] = [];
  const server = createServer(async (request, response) => {
    const call = JSON.parse(await readBody(request)) as { model: string; messages: { role: string; content: string }[] };
    const result = call.messages.findLast((message) => message.role === "tool");
    if (result) results.push(result.content);
    const code = snippets[results.length];
    const delta = code
      ? { tool_calls: [{ index: 0, id: `eval-${results.length}`, type: "function", function: { name: "typescript_eval", arguments: JSON.stringify({ code }) } }] }
      : { content: "Finished the counter." };
    const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model: call.model,
      choices: [{ index: 0, delta, finish_reason: code ? "tool_calls" : "stop" }] };
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const checkTurn = async (host: Announced) => {
    const runId = "counter-check";
    await rpc(host, "ragents.startOptions.select", { runId, optionId: "ragents.workspace.access", value: "full" });
    await rpc(host, "ragents.chat.send", { runId, text: "Run the counter." });
    await t.waitFor(async () => {
      const history = await rpc(host, "ragents.chat.actorHistory", { runId }) as ActorConversations;
      assert.ok(Object.values(history.actors).flat().some((message) => message.role === "assistant" && message.text === "Finished the counter."), JSON.stringify(history));
    }, { timeout: 90_000, interval: 250 });
    const resultOf = (index: number) => {
      const text = results[index]!;
      assert.match(text, /^\{/);
      return JSON.parse(text).result;
    };
    assert.deepEqual(resultOf(0), { name: "counter", actor: "@counter", views: 0, active: true });
    assert.deepEqual(resultOf(1), { count: 1, texts: ["example"] });
    assert.match(results[2]!, /cannot build React views.*Remove ragents\.views.*@schlenkr\/ragents\./);
  };
  return { url: `http://127.0.0.1:${address.port}/v1`, checkTurn };
};

for (const name of [PACKAGE_NAME, HEADLESS_PACKAGE_NAME]) test(`installed ${name} builds, type checks and runs a foreign plugin in an empty folder`, { timeout: 600_000 }, async (t) => {
  const headless = name === HEADLESS_PACKAGE_NAME;
  const directory = isolatedDirectory("ragents-package-plugin-");
  const children: ChildProcess[] = [];
  try {
    const folder = headless ? HEADLESS_PACKAGE_FOLDER : PACKAGE_FOLDER;
    const built = await buildPackage(path.join(directory, "build", folder), undefined, undefined, undefined, headless);
    const packed = run("npm", ["pack", "--pack-destination", path.join(directory, "build")], built.directory);
    assert.equal(packed.code, 0, packed.output);
    const tarball = readdirSync(path.join(directory, "build")).find((name) => name.endsWith(".tgz"));
    assert.ok(tarball, packed.output);
    const target = WORKSPACE_TOOL_TARGETS.find((entry) => entry === `${process.platform}-${process.arch}`);
    assert.ok(target, "the installed package needs a supported workstation platform");
    const tools = await buildToolsPackage(target, built.manifest.version as string, path.join(directory, "tools"));
    const packedTools = run("npm", ["pack", "--pack-destination", directory], tools.directory);
    assert.equal(packedTools.code, 0, packedTools.output);
    const toolsTarball = readdirSync(directory).find((name) => name.endsWith(".tgz"));
    assert.ok(toolsTarball, packedTools.output);
    const prefix = path.join(directory, "prefix");
    const installed = run("npm", ["install", "--global", "--prefix", prefix, "--no-audit", "--no-fund", path.join(directory, "build", tarball), path.join(directory, toolsTarball)], directory);
    assert.equal(installed.code, 0, installed.output);
    const packageRoot = path.join(prefix, ...process.platform === "win32" ? [] : ["lib"], "node_modules", ...name.split("/"));
    const ragents = path.join(packageRoot, "scripts/package/ragents.mjs");
    const toolsResolver = path.join(packageRoot, "packages/workspace-executor/src/bundled-tools.ts");
    const resolvedTools = run(process.execPath, ["--import", "tsx", "--input-type=module", "--eval",
      `import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(${JSON.stringify(path.join(packageRoot, "package.json"))});
const sandboxRoot = path.dirname(require.resolve("@anthropic-ai/sandbox-runtime/package.json"));
for (const arch of ["x64", "arm64"]) assert.ok(existsSync(path.join(sandboxRoot, "vendor/seccomp", arch, "apply-seccomp")));
assert.ok(existsSync(path.join(sandboxRoot, "vendor/java-proxy-agent/srt-proxy-agent.jar")));
const { resolveBundledTools } = await import(${JSON.stringify(pathToFileURL(toolsResolver).href)});
const tools = resolveBundledTools({ root: ${JSON.stringify(packageRoot)}, distribution: "package" });
assert.ok(tools.rg);
const rg = spawnSync(tools.rg, ["--version"], { encoding: "utf8" });
assert.equal(rg.status, 0, rg.stderr);
assert.match(rg.stdout, /^ripgrep /);
if (process.platform === "win32") {
  assert.ok(tools.bash);
  const bash = spawnSync(tools.bash, ["--noprofile", "--norc", "-c", "printf bundled-bash"], { encoding: "utf8" });
  assert.equal(bash.status, 0, bash.stderr);
  assert.equal(bash.stdout, "bundled-bash");
}`], path.join(packageRoot, "apps/server"));
    assert.equal(resolvedTools.code, 0, `the installed package executes its platform tools: ${resolvedTools.output}`);

    const compiler = path.join(packageRoot, "packages/ragents/src/typescript/async-compiler.ts");
    const compiled = run(process.execPath, ["--import", "tsx", "--input-type=module", "--eval",
      `const { compileVirtualTypeScriptAsync } = await import(${JSON.stringify(pathToFileURL(compiler).href)});
const result = await compileVirtualTypeScriptAsync({ sources: [{ fileName: "main.ts", text: "export const answer: number = 42;" }] });
if (!result.valid) throw new Error(JSON.stringify(result.diagnostics));`], path.join(packageRoot, "apps/server"));
    assert.equal(compiled.code, 0, `the compiler worker starts under node_modules: ${compiled.output}`);

    if (!headless) assertInstalledView(directory, packageRoot);

    const work = path.join(directory, "work");
    mkdirSync(work);
    writeFiles(path.join(work, "acme.greeting"), GREETING_PLUGIN);
    writeFiles(path.join(work, "acme.broken"), BROKEN_PLUGIN);
    if (headless) {
      const refused = run(process.execPath, [ragents, "plugin", "build", "./acme.greeting"], work);
      assert.equal(refused.code, 1, refused.output);
      assert.match(refused.output, /web half.*Install @schlenkr\/ragents to build it/);
      assert.equal(existsSync(path.join(work, "dist/plugins/acme.greeting")), false);
      rmSync(path.join(work, "acme.greeting/web"), { recursive: true });
    }
    const greeting = run(process.execPath, [ragents, "plugin", "build", "./acme.greeting"], work);
    assert.equal(greeting.code, 0, greeting.output);
    assert.equal(existsSync(path.join(work, "dist/plugins/acme.greeting/ragents-bundle.json")), true, greeting.output);
    const broken = run(process.execPath, [ragents, "plugin", "build", "./acme.broken"], work);
    assert.equal(broken.code, 1, "type checking also runs in the package");
    assert.match(broken.output, /server\/index\.ts:2:7: Type 'string' is not assignable to type 'number'/);

    if (headless) await assertHeadlessCore(directory, packageRoot);
    const model = headless ? await scriptedModel(t) : undefined;
    const profile = profileSource("greeting", [
      "ragents.orchestration", "ragents.workspace", "ragents.product", "./dist/plugins/acme.greeting",
      ...model ? ["ragents.ask", "ragents.actor-programs"] : [],
    ], model ? '"ragents.workspace": { PROCESS_SANDBOX: "off" },' : "");
    writeFileSync(path.join(work, "ragents.config.greeting.ts"), model ? profile.replace("https://models.invalid/v1", model.url) : profile);
    const host = spawn(process.execPath, [ragents, "start", "./ragents.config.greeting.ts", "--port", "0"], {
      cwd: work,
      env: { ...process.env, ACME_MODEL_KEY: "not-a-real-key", DATA_DIR: path.join(directory, "data"), RAGENTS_DEV: "", RAGENTS_HOST_TARBALL: path.join(directory, "build", tarball) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(host);
    const running = await announcement(host, []);
    if (model) await model.checkTurn(running);
    else await assertGreetingServed(running, path.join(packageRoot, "apps/web/dist"));
    const callEnvironment = { ...process.env, RAGENTS_URL: running.url, RAGENTS_TOKEN: running.token, DATA_DIR: path.join(directory, "call-data") };
    const called = run(process.execPath, [ragents, "call", "acme.greeting.hello", "--profile", "./ragents.config.greeting.ts", "--raw"], work, callEnvironment);
    assert.equal(called.code, 0, called.output);
    assert.match(called.output, /\{"text":"Hello from the bundle"\}/);
    const listed = run(process.execPath, [ragents, "call", "--list", "--profile", "./ragents.config.greeting.ts"], work, callEnvironment);
    assert.equal(listed.code, 0, listed.output);
    assert.match(listed.output, /acme.greeting.hello  Greets from the bundle/);
    const bootstrap = await rpc(running, "ragents.plugins.bootstrap") as HostBootstrap;
    assert.equal(bootstrap.headless === true, headless);
    assert.equal(bootstrap.hostPackage?.path, "/api/host-package");
    assert.equal((await fetch(`${running.url}/api/host-package`)).status, 401);
    const downloaded = await fetch(`${running.url}/api/host-package`, { headers: { authorization: `Bearer ${running.token}` } });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get("x-ragents-integrity"), bootstrap.hostPackage?.integrity);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), readFileSync(path.join(directory, "build", tarball)));
    await stopChild(host);
    const assertStartupError = (reason: RegExp, archive?: string) => {
      const rejected = spawnSync(process.execPath, ["--import", "tsx", "src/main.ts", "--port", "0"], {
        cwd: path.join(packageRoot, "apps/server"), encoding: "utf8", timeout: 15_000,
        env: {
          ...process.env,
          ACME_MODEL_KEY: "not-a-real-key",
          PRODUCT_PROFILE: "greeting",
          PRODUCT_PROFILE_FILE: path.join(work, "ragents.config.greeting.ts"),
          DATA_DIR: path.join(directory, "rejected-data"),
          RAGENTS_DEV: undefined,
          RAGENTS_NO_WEB: undefined,
          RAGENTS_HOST_TARBALL: archive,
        },
      });
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.match(rejected.stderr, reason);
      assert.doesNotMatch(rejected.stdout, /"ragents"/);
    };
    assertStartupError(/RAGENTS_HOST_TARBALL.*ENOENT/, path.join(directory, "missing.tgz"));
    if (headless) {
      const entry = path.join(packageRoot, "bundles/ragents.ask/server/index.js");
      writeFileSync(entry, "export {};");
      assertStartupError(/ragents\.ask.*revision/);
      rmSync(entry);
      assertStartupError(/ragents\.ask is missing server\/index\.js/);
    } else {
      rmSync(path.join(packageRoot, "apps/web/dist/index.html"));
      assertStartupError(/web is missing.*reinstall/);
    }
    for (const entry of ["apps/web/vite.config.ts", "apps/web/index.html"]) {
      assert.equal(existsSync(path.join(packageRoot, entry)), false, `${entry}: the package builds no web`);
    }
  } finally {
    for (const child of children) await stopChild(child);
    rmSync(directory, { recursive: true, force: true });
  }
});
