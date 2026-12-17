import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { joinedHost, readSharedHost, removeSharedHost, sharedHostFile, startOrJoin, workspaceDirectory, writeSharedHost } from "../src/shared-host.ts";

const healthy = (async () => Response.json({ pid: process.pid })) as typeof fetch;
const record = { url: "http://127.0.0.1:4800", token: "demo-token", pid: process.pid, version: "1.2.3" };
const temporary = (t: TestContext) => {
  const folder = mkdtempSync(path.join(tmpdir(), "shared-host-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test("workspace identity is stable across reloads, distinct by path and based on the saved workspace file", (t) => {
  const root = temporary(t);
  const a = path.join(root, "a", "project");
  const b = path.join(root, "b", "project");
  const file = path.join(root, "group.code-workspace");
  assert.match(path.basename(workspaceDirectory(root, [a])), /^project-[a-f0-9]{16}$/);
  assert.notEqual(workspaceDirectory(root, [a]), workspaceDirectory(root, [b]));
  assert.equal(workspaceDirectory(root, [a]), workspaceDirectory(root, [a + path.sep]));
  assert.equal(workspaceDirectory(root, [a, b], file), workspaceDirectory(root, [b], file));
  assert.equal(workspaceDirectory(root, []), path.join(root, "workspaces", "no-folder"));
});

test("a newer window stops the older host and takes over, an older window is asked to reload", async (t) => {
  const folder = temporary(t);
  writeSharedHost(folder, record);
  if (process.getuid) assert.equal(statSync(sharedHostFile(folder)).mode & 0o777, 0o600);
  removeSharedHost(folder, 1);
  assert.deepEqual(await readSharedHost(folder, record.version, healthy), record);
  const never = () => assert.fail("no signal for an older window");
  await assert.rejects(readSharedHost(folder, "1.2.2", healthy, () => true, never), /newer RAgents 1.2.3.*Reload this window/);
  const signals: string[] = [];
  let running = true;
  const signal = (_pid: number, name: NodeJS.Signals) => { signals.push(name); running = name !== "SIGTERM"; };
  assert.equal(await readSharedHost(folder, "1.2.10", healthy, () => running, signal), undefined);
  assert.deepEqual(signals, ["SIGTERM"]);
  assert.equal(existsSync(sharedHostFile(folder)), false);
  writeSharedHost(folder, record);
  const stubborn: string[] = [];
  assert.equal(await readSharedHost(folder, "1.2.4", healthy, () => true, (_pid, name) => stubborn.push(name), 50), undefined);
  assert.deepEqual(stubborn, ["SIGTERM", "SIGKILL"]);
  assert.equal(existsSync(sharedHostFile(folder)), false);
  const host = await startOrJoin(folder, "1.2.4", async () => ({ ...record, stop: async () => {}, exited: new Promise(() => {}) }), healthy);
  assert.ok(!host.joined);
});

test("unhealthy, reused and malformed shared records are discarded", async (t) => {
  const folder = temporary(t);
  for (const probe of [async () => Response.json({ pid: 1 }), async () => { throw new Error("refused"); }]) {
    writeSharedHost(folder, record);
    assert.equal(await readSharedHost(folder, record.version, probe as typeof fetch), undefined);
    assert.equal(existsSync(sharedHostFile(folder)), false);
  }
  writeFileSync(sharedHostFile(folder), "{", { mode: 0o600 });
  assert.equal(await readSharedHost(folder, record.version, healthy), undefined);
  assert.equal(existsSync(sharedHostFile(folder)), false);
});

test("two simultaneous launches recover a dead start marker, start once and join once", async (t) => {
  const folder = temporary(t);
  const lock = path.join(folder, ".vscode-start.lock");
  mkdirSync(lock);
  writeFileSync(path.join(lock, "owner-old.json"), JSON.stringify({ pid: 2147483646 }));
  let starts = 0;
  let stops = 0;
  const exited = Promise.withResolvers<number>();
  const launch = () => startOrJoin(folder, record.version, async () => {
    starts++;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { ...record, exited: exited.promise, stop: async () => { stops++; exited.resolve(0); } };
  }, healthy);
  const hosts = await Promise.all([launch(), launch()]);
  assert.equal(starts, 1);
  assert.match(hosts[0].workspaceId!, /^[0-9a-f]{64}$/);
  assert.equal(hosts[0].workspaceId, hosts[1].workspaceId);
  await hosts.find((host) => host.joined)!.stop();
  assert.equal(stops, 0);
  await hosts.find((host) => !host.joined)!.stop();
  assert.equal(existsSync(sharedHostFile(folder)), false);
  assert.equal(existsSync(lock), false);
});

test("a joined host reports the end of its process", async () => {
  let running = true;
  const host = joinedHost(record, () => running, 5);
  running = false;
  const keepAlive = setInterval(() => {}, 1_000);
  assert.equal(await host.exited, null);
  clearInterval(keepAlive);
});

test("a reused PID cannot keep a joined window connected to a dead host", async () => {
  const host = joinedHost(record, () => true, 5, async () => Response.json({ pid: record.pid + 1 }));
  const keepAlive = setInterval(() => {}, 1_000);
  try {
    assert.equal(await host.exited, null);
  } finally {
    clearInterval(keepAlive);
    await host.stop();
  }
});
