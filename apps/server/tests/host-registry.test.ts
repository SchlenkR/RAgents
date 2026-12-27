import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { promisify } from "node:util";
import { hostsTool } from "../../../plugins/ragents.workspace/server/hosts-tool.ts";
import { ragentsDataRoot } from "../src/data-directory.ts";
import { discoveredHostAccess, discoverHosts, registerHost } from "../src/host-registry.ts";
import { hostRecordFile, readHostRecord, removeHostRecord, writeHostRecord, writePrivateRecord } from "../src/host-record.ts";
import { announcement, isolatedDirectory, profileSource, stopChild } from "./foreign-plugin-fixture.ts";

const temporary = (t: TestContext) => {
  const root = isolatedDirectory("ragents-discovery-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
};

const entry = {
  pid: process.pid, url: "http://127.0.0.1:4800", profile: "demo", token: "test-token", kind: "cli" as const,
  dataDirectory: "/data", folders: ["/project"], version: "1.2.3", startedAt: new Date().toISOString(),
};

test("only authenticated runs.list follows a matching health probe and private values stay private", async (t) => {
  const root = temporary(t);
  const close = registerHost(entry, root);
  const file = path.join(root, "hosts", `${entry.pid}.json`);
  if (process.getuid) assert.equal(statSync(file).mode & 0o777, 0o600);
  const calls: string[] = [];
  const found = await discoverHosts([], root, async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, "error");
    if (String(url).endsWith("/health")) {
      assert.equal(init?.headers, undefined);
      return Response.json({ pid: entry.pid });
    }
    assert.equal(JSON.parse(String(init?.body)).method, "ragents.runs.list");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
    return Response.json({ result: [{ id: "run-a", title: "Test", state: "running", pendingActions: 0, runningTurns: 2, updatedAt: 1234, metadata: { private: true } }] });
  });
  assert.deepEqual(calls, [entry.url + "/health", entry.url + "/rpc"]);
  assert.equal(found[0]?.runningTurns, 2);
  assert.deepEqual(found[0]?.runs, [{ id: "run-a", title: "Test", state: "running", pendingActions: 0, updatedAt: 1234 }]);
  assert.doesNotMatch(JSON.stringify(found), /token|private/);
  assert.deepEqual(await discoverHosts([entry.pid], root), []);
  const denied = await discoverHosts([], root, async (url) => String(url).endsWith("/health") ? Response.json({ pid: entry.pid }) : new Response("", { status: 401 }));
  assert.equal(denied.length, 1);
  assert.equal(denied[0]?.runs, undefined);
  assert.equal(denied[0]?.runError, "Sign-in required");
  close();
  assert.ok(!existsSync(file));
});

test("discovery reports each host as soon as it answers and says why runs are missing", async (t) => {
  const root = temporary(t);
  const slowUrl = "http://127.0.0.1:4801";
  registerHost(entry, root);
  registerHost({ ...entry, pid: process.ppid, url: slowUrl }, root);
  const slow = Promise.withResolvers<Response>();
  const seen: number[] = [];
  const discovery = discoverHosts([], root, async (url) => {
    const isSlow = String(url).startsWith(slowUrl);
    if (String(url).endsWith("/health")) return Response.json({ pid: isSlow ? process.ppid : process.pid });
    return isSlow ? slow.promise : Response.json({ result: [] });
  }, (host) => { seen.push(host.pid); });
  const deadline = Date.now() + 2_000;
  while (seen.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(seen, [process.pid], "the slow host does not hold back the other one");
  slow.resolve(new Response("", { status: 403 }));
  const hosts = await discovery;
  const slowHost = hosts.find((host) => host.pid === process.ppid);
  assert.deepEqual([slowHost?.runs, slowHost?.runError], [undefined, "No access to its runs"]);
  assert.deepEqual(hosts.find((host) => host.pid === process.pid)?.runs, []);
});

test("a host that is too busy to answer keeps its record, and only the owner process learns its token", async (t) => {
  const root = temporary(t);
  const file = path.join(root, "hosts", `${entry.pid}.json`);
  registerHost(entry, root);
  const busy = async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); };
  const [host] = await discoverHosts([], root, busy);
  assert.deepEqual([host?.runs, host?.runError], [undefined, "Not responding"]);
  assert.ok(existsSync(file));
  assert.deepEqual(await discoveredHostAccess(entry.pid, root, async () => Response.json({ pid: entry.pid })), { url: entry.url, token: "test-token" });
  assert.equal(await discoveredHostAccess(entry.pid, root, async () => { throw new Error("connection refused"); }), undefined);
  assert.ok(!existsSync(file));
  assert.equal(await discoveredHostAccess(entry.pid, root), undefined);
});

test("readers discard dead or mismatched hosts and reject unsafe records before making requests", async (t) => {
  const root = temporary(t);
  const file = path.join(root, "hosts", `${entry.pid}.json`);
  registerHost({ ...entry, pid: 2147483646 }, root);
  let calls = 0;
  const probe = async () => { calls++; return Response.json({ pid: 1 }); };
  for (const url of ["https://example.org", "http://127.0.0.1.example.org:80", "http://user@127.0.0.1:1234"]) {
    writePrivateRecord(file, { ...entry, url });
    assert.deepEqual(await discoverHosts([], root, probe), []);
  }
  assert.ok(!existsSync(path.join(root, "hosts", "2147483646.json")));
  if (process.getuid) {
    writePrivateRecord(file, entry);
    chmodSync(file, 0o644);
    assert.deepEqual(await discoverHosts([], root, probe), []);
    rmSync(file);
    const target = path.join(root, "target");
    writePrivateRecord(target, entry);
    symlinkSync(target, file);
    assert.deepEqual(await discoverHosts([], root, probe), []);
    assert.ok(existsSync(target));
  }
  assert.equal(calls, 0);
  registerHost(entry, root);
  assert.deepEqual(await discoverHosts([], root, probe), []);
  assert.equal(calls, 1);
  assert.ok(!existsSync(file));
  registerHost(entry, root);
  await discoverHosts([], root, async () => {
    registerHost({ ...entry, version: "new" }, root);
    throw new Error("old server ended");
  });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, "new");
});

test("a broken CLI record cannot prevent a replacement and old cleanup leaves it alone", (t) => {
  const root = temporary(t);
  writeFileSync(hostRecordFile(root), "{", { mode: 0o600 });
  assert.equal(readHostRecord(root), undefined);
  writeHostRecord(root, { ...entry, log: "host.log" });
  removeHostRecord(root, 1);
  assert.equal(readHostRecord(root)?.pid, entry.pid);
});

test("a killed host leaves a recoverable journal and registry, a clean stop removes both", { timeout: 60_000 }, async (t) => {
  const home = temporary(t);
  const root = ragentsDataRoot(home, process.platform, { LOCALAPPDATA: home });
  const profile = path.join(home, "ragents.config.demo.ts");
  const data = path.join(home, "data");
  const lock = path.join(data, "runs", ".writer.lock");
  writeFileSync(profile, profileSource("demo", ["ragents.orchestration", "ragents.workspace", "ragents.product"]));
  const env = {
    ...process.env, HOME: home, LOCALAPPDATA: home, ACME_MODEL_KEY: "demo-key", PRODUCT_PROFILE: "demo",
    PRODUCT_PROFILE_FILE: profile, DATA_DIR: data, RAGENTS_DEV: "1", BIND_ADDRESS: "127.0.0.1",
    RAGENTS_HOST_KIND: "vscode", RAGENTS_PARENT_PID: String(process.pid), RAGENTS_HOST_FOLDERS: JSON.stringify([home]),
  };
  const start = async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--port", "0"], { env, stdio: ["ignore", "pipe", "pipe"] });
    t.after(() => stopChild(child));
    await announcement(child, []);
    return child;
  };
  const first = await start();
  const [host] = await discoverHosts([], root);
  assert.equal(host.pid, first.pid);
  assert.equal(host.kind, "vscode");
  assert.deepEqual(host.folders, [home]);
  assert.deepEqual(host.runs, []);
  const cli = await promisify(execFile)(process.execPath, ["--import", "tsx", "../../scripts/agent/agent-cli.ts", "hosts", "--json"], { env });
  assert.equal(JSON.parse(cli.stdout)[0].pid, first.pid);
  assert.doesNotMatch(cli.stdout, /token/i);
  const ended = once(first, "exit");
  first.kill("SIGKILL");
  await ended;
  assert.ok(existsSync(lock));
  assert.deepEqual(await discoverHosts([], root), []);
  assert.ok(!existsSync(path.join(root, "hosts", `${first.pid}.json`)));
  const next = await start();
  await stopChild(next);
  assert.ok(!existsSync(path.join(root, "hosts", `${next.pid}.json`)));
  assert.ok(!existsSync(lock));
});

test("an embedded host keeps its data in the project and stays out of the host list", { timeout: 60_000 }, async (t) => {
  const home = temporary(t);
  const root = ragentsDataRoot(home, process.platform, { LOCALAPPDATA: home });
  const project = path.join(home, "project");
  const data = path.join(project, "data");
  const profile = path.join(home, "ragents.config.demo.ts");
  mkdirSync(project);
  writeFileSync(path.join(project, "package.json"), "{}");
  writeFileSync(profile, profileSource("demo", ["ragents.orchestration", "ragents.workspace", "ragents.product"]));
  const start = (kind: string) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--port", "0"], {
      env: {
        ...process.env, HOME: home, LOCALAPPDATA: home, ACME_MODEL_KEY: "demo-key", PRODUCT_PROFILE: "demo",
        PRODUCT_PROFILE_FILE: profile, DATA_DIR: data, RAGENTS_DEV: "1", BIND_ADDRESS: "127.0.0.1", RAGENTS_HOST_KIND: kind,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => stopChild(child));
    return child;
  };
  const refused = start("server");
  const [code] = await once(refused, "exit");
  assert.notEqual(code, 0);
  assert.ok(!existsSync(data));
  const embedded = start("embedded");
  await announcement(embedded, []);
  assert.ok(existsSync(path.join(data, "runs")));
  assert.deepEqual(await discoverHosts([], root), []);
  assert.ok(!existsSync(root), "an embedded host writes nothing to the shared data folder");
  await stopChild(embedded);
});

test("a host with RAGENTS_HOME keeps everything there, and it and the user's hosts do not see each other", { timeout: 60_000 }, async (t) => {
  const user = temporary(t);
  const shared = ragentsDataRoot(user, process.platform, { LOCALAPPDATA: user });
  const project = path.join(user, "project");
  const home = path.join(project, "ragents-home");
  const profile = path.join(project, "ragents.config.demo.ts");
  mkdirSync(project);
  writeFileSync(path.join(project, "package.json"), '{"type":"module"}');
  writeFileSync(profile, profileSource("demo", ["ragents.orchestration", "ragents.workspace", "ragents.product"]));
  const { DATA_DIR: _, RAGENTS_HOST_KIND: __, ...environment } = process.env;
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--port", "0"], {
    env: {
      ...environment, HOME: user, LOCALAPPDATA: user, RAGENTS_HOME: home, ACME_MODEL_KEY: "demo-key", PRODUCT_PROFILE: "demo",
      PRODUCT_PROFILE_FILE: profile, RAGENTS_DEV: "1", BIND_ADDRESS: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => stopChild(child));
  await announcement(child, []);
  assert.ok(existsSync(path.join(home, "demo", "runs")));
  assert.ok(!existsSync(shared), "the user's shared data folder stays untouched");
  const own = await discoverHosts([], home);
  assert.deepEqual(own.map((host) => [host.pid, host.profile]), [[child.pid, "demo"]]);
  registerHost(entry, shared);
  assert.deepEqual((await discoverHosts([], home)).map(({ pid }) => pid), [child.pid]);
  await stopChild(child);
  assert.deepEqual(await discoverHosts([], home), []);
});

test("the agent tool checks access before discovery, excludes itself and limits run details", async () => {
  let allowed = false;
  let calls = 0;
  const tool = hostsTool(() => allowed, async (exclude) => {
    calls++;
    assert.deepEqual(exclude, [process.pid]);
    return [{ ...entry, folders: [path.join("work", "project")],
      runs: Array.from({ length: 11 }, (_, index) => ({ id: `run-${index}`, title: "Test", state: "idle", pendingActions: 0, updatedAt: 1234, ...(index === 0 ? { locked: "Damaged" } : {}) })) }];
  });
  const call = async () => tool.run({ caller: { runId: "test" } } as never, "test", {} as never);
  await assert.rejects(call, /administrator/);
  assert.equal(calls, 0);
  allowed = true;
  const result = await call();
  assert.deepEqual(result, { moreHosts: false, hosts: [{
    profile: entry.profile, workspace: ["project"], kind: entry.kind, version: entry.version,
    runs: Array.from({ length: 10 }, (_, index) => ({ title: "Test", state: index === 0 ? "locked" : "idle", lastActivity: "1970-01-01T00:00:01.234Z" })),
    moreRuns: true,
  }] });
});
