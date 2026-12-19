import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { hostRoot } from "../src/host-version.ts";
import { writeBundle } from "./bundle-fixture.ts";
import { announcement, isolatedDirectory, profileSource, rpc, stopChild } from "./foreign-plugin-fixture.ts";

const timeout = 120_000;
const webBundle = "/plugins/ragents.actor-programs/web/index.js";
const listRuns = { jsonrpc: "2.0", id: 1, method: "ragents.runs.list", params: {} };

const start = (t: TestContext, args: string[], mode: "stdio" | "users" | "token" | "default" | "private") => {
  const directory = isolatedDirectory("ragents-without-web-");
  const profile = path.join(directory, "ragents.config.demo.ts");
  const root = path.join(directory, "host");
  const scripts = mode === "token" ? ["scripts/package", "scripts/remote", "scripts/provision"] : [];
  for (const entry of ["package.json", "apps/server/package.json", "apps/server/tsconfig.json", "apps/server/src", ...scripts]) {
    cpSync(path.join(hostRoot(), entry), path.join(root, entry), { recursive: true });
  }
  for (const entry of ["node_modules", "apps/server/node_modules", "packages", "plugins", "bundles"]) {
    symlinkSync(path.join(hostRoot(), entry), path.join(root, entry), "junction");
  }
  const upload = writeBundle(path.join(directory, "acme.files"), {
    server: `export const plugin = {
  create: () => ({
    manifest: { id: "acme.files" },
    register: (host) => host.http({
      id: "acme.files.upload",
      isApiPath: (path) => path === "/files/upload",
      matches: (request, url) => request.method === "POST" && url.pathname === "/files/upload",
      handle: async ({ request, response }) => { request.pipe(response); },
    }),
  }),
};`,
  });
  const source = profileSource("demo", ["ragents.orchestration", "ragents.workspace", "ragents.product", "ragents.ask", "ragents.actor-programs", upload]);
  const users = 'export const users = [{ id: "tester", password: "example-password", rights: ["*"] }];';
  const configured = mode === "private" ? source.replace(/PORT: \d+/, "PORT: 0") : source;
  writeFileSync(profile, mode === "users" ? `${configured}\n${users}\n` : configured);
  const command = mode === "token" ? ["../../scripts/package/ragents.mjs", "start", profile] : ["--import", "tsx", "src/main.ts"];
  const child = spawn(process.execPath, [...command, ...args], {
    cwd: path.join(root, "apps/server"),
    env: {
      ...process.env,
      HOME: directory,
      LOCALAPPDATA: directory,
      DATA_DIR: path.join(directory, "data"),
      PRODUCT_PROFILE: "demo",
      PRODUCT_PROFILE_FILE: profile,
      ACME_MODEL_KEY: "demo-key",
      ACCESS_TOKEN: undefined,
      PLUGINS: undefined,
      PORT: undefined,
      BIND_ADDRESS: "127.0.0.1",
      RAGENTS_DEV: undefined,
      RAGENTS_HOST_TARBALL: undefined,
      RAGENTS_STDIO: undefined,
      RAGENTS_NO_WEB: undefined,
      RAGENTS_NO_HTTP: undefined,
    },
  });
  t.after(async () => {
    await stopChild(child);
    rmSync(directory, { recursive: true, force: true });
  });
  return child;
};

test("stdio serves RPC and closes cleanly without web sources or built pages", { timeout }, async (t) => {
  const child = start(t, ["--stdio"], "stdio");
  const errors: string[] = [];
  child.stderr.on("data", (chunk) => errors.push(String(chunk)));
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  child.stdin.write(`${JSON.stringify(listRuns)}\n`);
  const reply = await lines[Symbol.asyncIterator]().next();
  assert.ok(!reply.done, errors.join(""));
  assert.deepEqual(JSON.parse(reply.value), { jsonrpc: "2.0", id: 1, result: [] });
  child.stdin.end();
  assert.equal((await exited)[0], 0, errors.join(""));
});

test("port zero in the profile reserves stdout for the announcement", { timeout }, async (t) => {
  const child = start(t, ["--no-web"], "private");
  const output: string[] = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  const host = await announcement(child, []);
  assert.deepEqual(await rpc(host, listRuns.method), []);
  await stopChild(child);
  assert.deepEqual(JSON.parse(output.join("")), { ragents: host });
});

test("HTTP still requires the built web by default", { timeout }, async (t) => {
  const child = start(t, ["--port", "0"], "default");
  await assert.rejects(announcement(child, []), /The host's web is missing.*reinstall it/);
  assert.equal(child.exitCode, 1);
});

test("--no-web keeps sign-in, RPC and plugin delivery without web sources or built pages", { timeout }, async (t) => {
  const host = await announcement(start(t, ["--port", "0", "--no-web"], "users"), []);
  assert.equal((await fetch(host.url + "/health")).status, 200);
  const upload = { method: "POST", body: "file content" };
  for (const route of ["/rpc", "/rpc/stream", "/api/plugins", "/files/runs/demo/attachments/file", webBundle + ".map"]) {
    assert.equal((await fetch(host.url + route)).status, 401, route);
  }
  assert.equal((await fetch(host.url + "/files/upload", upload)).status, 401);
  const login = await fetch(host.url + "/api/access/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "tester", password: "example-password" }),
  });
  assert.equal(login.status, 200);
  const headers = { cookie: login.headers.get("set-cookie")!.split(";")[0]! };
  const foreign = { ...headers, origin: "https://foreign.invalid" };
  assert.equal((await fetch(host.url + "/files/upload", { ...upload, headers: foreign })).status, 403);
  const response = await fetch(host.url + "/rpc", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(listRuns),
  });
  assert.deepEqual(await response.json(), { jsonrpc: "2.0", id: 1, result: [] });
  const bootstrap = await fetch(host.url + "/rpc", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ ...listRuns, method: "ragents.plugins.bootstrap" }),
  });
  const { result } = await bootstrap.json();
  assert.equal(result.headless, true);
  assert.equal(result.extensionApi, 0);
  assert.equal(await (await fetch(host.url + "/files/upload", { ...upload, headers })).text(), upload.body);
  for (const route of ["/", "/index.html", "/run-panel.html", "/assets/main.js", "/ragents.css?v=1", "/help", "/help/index.html", webBundle, webBundle + ".map"]) {
    const page = await fetch(host.url + route, { headers, redirect: "manual" });
    assert.equal(page.status, 404, route);
    assert.match(page.headers.get("content-type") ?? "", /^text\/plain/, route);
    assert.match(await page.text(), /runs without the web interface/, route);
  }
});

test("ragents start passes --no-web and keeps the access token gate", { timeout }, async (t) => {
  const host = await announcement(start(t, ["--no-web", "--port", "0"], "token"), []);
  for (const route of ["/", "/rpc", "/files/upload", webBundle + ".map", "/plugins/ragents.actor-programs/server/index.js"]) {
    assert.equal((await fetch(host.url + route)).status, 401, route);
  }
  assert.deepEqual(await rpc(host, listRuns.method), []);
  assert.equal((await fetch(host.url + webBundle)).status, 404);
  assert.equal((await fetch(host.url, { headers: { authorization: `Bearer ${host.token}` } })).status, 404);
});
