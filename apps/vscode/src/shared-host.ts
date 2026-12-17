import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { HostAnnouncement, RunningHost } from "./host-process";

export interface SharedHostRecord extends HostAnnouncement {
  readonly version: string;
}

/** The local host one VS Code window started for a profile; further windows join it instead of starting a second host on the same data. */
export const sharedHostFile = (dataDirectory: string): string => path.join(dataDirectory, "vscode-host.json");

export const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
};

const parseRecord = (text: string): SharedHostRecord | undefined => {
  const record = JSON.parse(text) as Partial<SharedHostRecord>;
  if (typeof record.url !== "string" || typeof record.version !== "string" || !Number.isInteger(record.pid) || (record.pid ?? 0) < 1) return undefined;
  return { url: record.url, token: typeof record.token === "string" ? record.token : undefined, pid: record.pid!, version: record.version };
};

export const readSharedHost = async (dataDirectory: string, version: string, probe: typeof fetch = fetch, alive: (pid: number) => boolean = processAlive): Promise<SharedHostRecord | undefined> => {
  let record: SharedHostRecord | undefined;
  try {
    record = parseRecord(readFileSync(sharedHostFile(dataDirectory), "utf8"));
  } catch {
    return undefined;
  }
  if (!record || record.version !== version || !alive(record.pid)) return undefined;
  try {
    const response = await probe(new URL("/health", record.url), { signal: AbortSignal.timeout(2_000) });
    return response.ok ? record : undefined;
  } catch {
    return undefined;
  }
};

export const writeSharedHost = (dataDirectory: string, record: SharedHostRecord): void => {
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(sharedHostFile(dataDirectory), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
};

export const removeSharedHost = (dataDirectory: string, pid: number): void => {
  try {
    if (parseRecord(readFileSync(sharedHostFile(dataDirectory), "utf8"))?.pid !== pid) return;
  } catch {
    return;
  }
  rmSync(sharedHostFile(dataDirectory), { force: true });
};

/** A host of another window: this window never stops it, and learns of its end by watching the process. */
export const joinedHost = (record: SharedHostRecord, alive: (pid: number) => boolean = processAlive, intervalMs = 2_000): RunningHost => ({
  url: record.url,
  token: record.token,
  pid: record.pid,
  joined: true,
  exited: new Promise((resolve) => {
    const timer = setInterval(() => {
      if (alive(record.pid)) return;
      clearInterval(timer);
      resolve(null);
    }, intervalMs);
    timer.unref?.();
  }),
  stop: async () => {},
});
