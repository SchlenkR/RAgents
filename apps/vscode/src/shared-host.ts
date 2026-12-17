import { createHash } from "node:crypto";
import path from "node:path";
import { processAlive } from "@ragents/engine/src/runtime/owner-lock.ts";
import { withLock } from "../../server/src/folder-install";
import { hostPidAt, loopbackUrl, readPrivateRecord, removeIfUnchanged, writePrivateRecord } from "../../server/src/host-record";
import type { HostAnnouncement, RunningHost } from "./host-process";

export const workspaceDirectory = (profile: string, folders: readonly string[], workspaceFile?: string): string => {
  const identity = workspaceFile ?? folders[0];
  const base = path.join(profile, "workspaces");
  if (!identity) return path.join(base, "no-folder");
  const absolute = path.resolve(identity);
  const name = path.basename(absolute).replace(/\.code-workspace$/i, "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
  const hash = createHash("sha256").update(absolute).digest("hex").slice(0, 16);
  return path.join(base, `${name || "root"}-${hash}`);
};

export interface SharedHostRecord extends HostAnnouncement {
  readonly version: string;
}

export const sharedHostFile = (dataDirectory: string): string => path.join(dataDirectory, "vscode-host.json");

const parseRecord = (text: string): SharedHostRecord | undefined => {
  try {
    const record = JSON.parse(text) as SharedHostRecord;
    if (!loopbackUrl(record.url) || typeof record.version !== "string" || !Number.isSafeInteger(record.pid) || record.pid < 1) return;
    return { url: record.url, token: typeof record.token === "string" ? record.token : undefined, pid: record.pid, version: record.version };
  } catch {
    return undefined;
  }
};

const newer = (left: string, right: string): boolean => {
  const parts = (value: string) => value.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(left), parts(right)];
  const index = a.findIndex((part, position) => part !== (b[position] ?? 0));
  return index >= 0 && a[index]! > (b[index] ?? 0);
};

const stopOlderHost = async (pid: number, alive: (pid: number) => boolean, signal: (pid: number, name: NodeJS.Signals) => void, waitMs: number): Promise<void> => {
  signal(pid, "SIGTERM");
  const deadline = Date.now() + waitMs;
  while (alive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  if (alive(pid)) signal(pid, "SIGKILL");
};

/** A host of an older version is stopped so the newer window takes over; a newer one asks this window to reload. */
export const readSharedHost = async (dataDirectory: string, version: string, probe = fetch, alive = processAlive,
  signal: (pid: number, name: NodeJS.Signals) => void = (pid, name) => process.kill(pid, name), waitMs = 10_000): Promise<SharedHostRecord | undefined> => {
  const file = sharedHostFile(dataDirectory);
  const text = readPrivateRecord(file);
  if (text === undefined) return;
  const record = parseRecord(text);
  if (!record || !alive(record.pid) || await hostPidAt(record.url, probe) !== record.pid) {
    removeIfUnchanged(file, text);
    return;
  }
  if (record.version === version) return record;
  if (newer(record.version, version)) throw new Error(`Another VS Code window already runs the newer RAgents ${record.version} for this workspace. Reload this window to use it.`);
  await stopOlderHost(record.pid, alive, signal, waitMs);
  removeIfUnchanged(file, text);
  return undefined;
};

export const writeSharedHost = (directory: string, record: SharedHostRecord): void => {
  writePrivateRecord(sharedHostFile(directory), record);
};

export const removeSharedHost = (directory: string, pid: number): void => {
  const file = sharedHostFile(directory);
  const text = readPrivateRecord(file);
  if (text && parseRecord(text)?.pid === pid) removeIfUnchanged(file, text);
};

export const startOrJoin = (directory: string, version: string, start: () => Promise<RunningHost>, probe = fetch): Promise<RunningHost> =>
  withLock(path.join(directory, ".vscode-start.lock"), async () => {
    const workspaceId = createHash("sha256").update(directory).digest("hex");
    const record = await readSharedHost(directory, version, probe);
    if (record) return { ...joinedHost(record, processAlive, 2_000, probe), workspaceId };
    const host = await start();
    try {
      writeSharedHost(directory, { url: host.url, token: host.token, pid: host.pid, version });
    } catch (error) {
      await host.stop();
      throw error;
    }
    void host.exited.then(() => removeSharedHost(directory, host.pid));
    return { ...host, workspaceId };
  });

export const joinedHost = (record: SharedHostRecord, alive = processAlive, intervalMs = 2_000, probe = fetch): RunningHost => {
  const exited = Promise.withResolvers<null>();
  let missed = 0;
  const timer = setInterval(async () => {
    if (alive(record.pid)) {
      const pid = await hostPidAt(record.url, probe);
      if (pid === record.pid) { missed = 0; return; }
      if (pid === undefined && ++missed < 3) return;
    }
    clearInterval(timer);
    exited.resolve(null);
  }, intervalMs);
  timer.unref();
  return { ...record, joined: true, exited: exited.promise, stop: async () => { clearInterval(timer); } };
};
