import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { joinedHost, readSharedHost, removeSharedHost, sharedHostFile, writeSharedHost } from "../src/shared-host.ts";

const healthy = (async () => new Response("ok")) as typeof fetch;
const record = { url: "http://127.0.0.1:4800", token: "demo-token", pid: 4242, version: "1.2.3" };

test("a second window joins a living host of the same version and leaves others alone", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "shared-host-"));
  assert.equal(await readSharedHost(folder, "1.2.3", healthy, () => true), undefined);
  writeSharedHost(folder, record);
  assert.equal(statSync(sharedHostFile(folder)).mode & 0o777, 0o600);
  assert.deepEqual(await readSharedHost(folder, "1.2.3", healthy, () => true), record);
  assert.equal(await readSharedHost(folder, "1.2.4", healthy, () => true), undefined);
  assert.equal(await readSharedHost(folder, "1.2.3", healthy, () => false), undefined);
  assert.equal(await readSharedHost(folder, "1.2.3", (async () => { throw new Error("refused"); }) as typeof fetch, () => true), undefined);
  removeSharedHost(folder, 1);
  assert.deepEqual(await readSharedHost(folder, "1.2.3", healthy, () => true), record);
  removeSharedHost(folder, record.pid);
  assert.equal(await readSharedHost(folder, "1.2.3", healthy, () => true), undefined);
});

test("a joined host is never stopped by this window and reports the end of its process", async () => {
  let running = true;
  const host = joinedHost(record, () => running, 5);
  assert.equal(host.joined, true);
  await host.stop();
  running = false;
  const keepAlive = setInterval(() => {}, 1_000);
  assert.equal(await host.exited, null);
  clearInterval(keepAlive);
});
