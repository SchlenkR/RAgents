import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { localHttpUrl } from "./bind-address.js";

export interface HostRecord {
  readonly profile: string;
  readonly url: string;
  readonly pid: number;
  readonly log: string;
  readonly startedAt: string;
}

export const writePrivateRecord = (file: string, value: object): string => {
  const text = JSON.stringify(value) + "\n";
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
    return text;
  } finally {
    rmSync(temp, { force: true });
  }
};

const readRecord = (file: string, privateOnly: boolean): string | undefined => {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) return undefined;
  if (process.getuid && stat.uid !== process.getuid()) return undefined;
  if (process.getuid && (privateOnly ? (stat.mode & 0o777) !== 0o600 : (stat.mode & 0o022) !== 0)) return undefined;
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
};

export const readPrivateRecord = (file: string) => readRecord(file, true);

export const removeIfUnchanged = (file: string, original: string): void => {
  if (readPrivateRecord(file) === original) rmSync(file, { force: true });
};

export const loopbackUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && parsed.origin === url && Boolean(parsed.port)
      && (/^127\.\d+\.\d+\.\d+$/.test(parsed.hostname) || parsed.hostname === "[::1]");
  } catch {
    return false;
  }
};

/** The PID that answers at the address; "silent" when the address accepts the request but does not answer in time. */
export const hostAnswerAt = async (url: string, probe = fetch): Promise<number | "silent" | undefined> => {
  try {
    const response = await probe(new URL("/health", url), { redirect: "error", signal: AbortSignal.timeout(2_000) });
    const body = response.ok ? await response.json() as { pid?: unknown } : undefined;
    return typeof body?.pid === "number" ? body.pid : undefined;
  } catch (error) {
    return error instanceof Error && error.name === "TimeoutError" ? "silent" : undefined;
  }
};

export const hostPidAt = async (url: string, probe = fetch): Promise<number | undefined> => {
  const answer = await hostAnswerAt(url, probe);
  return answer === "silent" ? undefined : answer;
};

export const hostRecordFile = (dataDirectory: string): string => path.join(dataDirectory, "host.json");

export const readHostRecord = (dataDirectory: string): HostRecord | undefined => {
  const file = hostRecordFile(dataDirectory);
  const text = readRecord(file, false);
  if (text === undefined) return undefined;
  try {
    const record = JSON.parse(text) as HostRecord;
    if (typeof record.url === "string" && Number.isSafeInteger(record.pid) && record.pid > 0) return record;
  } catch {
    // Older versions wrote directly to the file.
  }
  removeIfUnchanged(file, text);
  return undefined;
};

export const writeHostRecord = (dataDirectory: string, record: HostRecord): void => {
  writePrivateRecord(hostRecordFile(dataDirectory), record);
};

export const removeHostRecord = (dataDirectory: string, pid: number): void => {
  if (readHostRecord(dataDirectory)?.pid === pid) rmSync(hostRecordFile(dataDirectory), { force: true });
};

/** ragents run and ragents start record the same host in the profile's data folder; a port 0 picks its own port and cannot be recorded. */
export const noteHost = (profile: string, dataDirectory: string, port: number, bindAddress?: string): ((pid: number) => void) | undefined =>
  port > 0 ? (pid: number): void => writeHostRecord(dataDirectory, {
    profile,
    url: localHttpUrl(bindAddress, port),
    pid,
    log: path.join(dataDirectory, "logs", "server.log"),
    startedAt: new Date().toISOString(),
  }) : undefined;
