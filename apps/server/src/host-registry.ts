import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { processAlive } from "@ragents/engine/src/runtime/owner-lock.ts";
import type { ListedSession } from "./chat-handler.js";
import { ragentsDataRoot } from "./data-directory.js";
import { hostAnswerAt, loopbackUrl, readPrivateRecord, removeIfUnchanged, writePrivateRecord } from "./host-record.js";

interface Entry {
  pid: number;
  url: string;
  token?: string;
  profile: string;
  dataDirectory: string;
  folders: string[];
  version: string;
  kind: "vscode" | "cli" | "server";
  startedAt: string;
}

export type DiscoveredRun = Pick<ListedSession, "id" | "title" | "state" | "pendingActions" | "updatedAt" | "locked">;

export interface DiscoveredHost extends Omit<Entry, "token"> {
  runningTurns?: number;
  runs?: DiscoveredRun[];
  /** Why the host did not provide its runs. */
  runError?: string;
}

const registry = (root: string, create: boolean) => {
  const directory = path.join(root, "hosts");
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022))))
    throw new Error(`Unsafe RAgents host registry at ${directory}. Check ownership and write permissions.`);
  return directory;
};

export const registerHost = (host: Entry, root = ragentsDataRoot()): (() => void) => {
  if (!loopbackUrl(host.url)) throw new Error("Host discovery requires a loopback URL.");
  const file = path.join(registry(root, true)!, `${host.pid}.json`);
  const original = writePrivateRecord(file, host);
  return () => removeIfUnchanged(file, original);
};

const isListedRun = (run: Partial<ListedSession> | null): run is ListedSession => typeof run?.id === "string" && typeof run.title === "string"
  && typeof run.state === "string" && Number.isSafeInteger(run.pendingActions) && Number.isFinite(run.updatedAt);

const discoveredRun = ({ id, title, state, pendingActions, updatedAt, locked }: ListedSession): DiscoveredRun =>
  ({ id, title, state, pendingActions, updatedAt, ...(locked === undefined ? {} : { locked }) });

/** The record of a live host; one whose process has ended or whose address belongs to another process is removed. */
const readEntry = async (file: string, probe: typeof fetch): Promise<{ entry: Entry; silent: boolean } | undefined> => {
  const text = readPrivateRecord(file);
  if (text === undefined) return;
  let entry: Entry;
  try {
    entry = JSON.parse(text);
  } catch {
    removeIfUnchanged(file, text);
    return;
  }
  const valid = entry && typeof entry.url === "string" && (entry.token === undefined || typeof entry.token === "string")
    && path.basename(file) === `${entry.pid}.json` && processAlive(entry.pid)
    && loopbackUrl(entry.url) && typeof entry.profile === "string" && typeof entry.dataDirectory === "string"
    && Array.isArray(entry.folders) && entry.folders.every((folder) => typeof folder === "string")
    && ["vscode", "cli", "server"].includes(entry.kind) && typeof entry.version === "string" && typeof entry.startedAt === "string";
  const answer = valid ? await hostAnswerAt(entry.url, probe) : undefined;
  if (answer === undefined || answer !== "silent" && answer !== entry.pid) {
    removeIfUnchanged(file, text);
    return;
  }
  return { entry, silent: answer === "silent" };
};

const readRuns = async (url: string, token: string | undefined, probe: typeof fetch): Promise<Pick<DiscoveredHost, "runs" | "runningTurns" | "runError">> => {
  try {
    const response = await probe(`${url}/rpc`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4_000),
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", method: "ragents.runs.list", params: {}, id: 1 }),
    });
    if (response.status === 401) return { runError: "Sign-in required" };
    if (response.status === 403) return { runError: "No access to its runs" };
    const result = response.ok ? (await response.json() as { result?: unknown }).result : undefined;
    if (!Array.isArray(result) || !result.every(isListedRun)) return { runError: "Its runs cannot be read" };
    const counted = result.every((run) => Number.isSafeInteger(run.runningTurns) || run.runningTurns === undefined && !run.running && run.state !== "running");
    return {
      runs: result.map(discoveredRun),
      ...(counted ? { runningTurns: result.reduce((sum, run) => sum + (run.runningTurns ?? 0), 0) } : {}),
    };
  } catch {
    return { runError: "Its runs cannot be read" };
  }
};

const inspect = async (file: string, probe: typeof fetch): Promise<DiscoveredHost | undefined> => {
  const found = await readEntry(file, probe);
  if (!found) return;
  const { pid, url, profile, dataDirectory, folders, version, kind, startedAt, token } = found.entry;
  return { pid, url, profile, dataDirectory, folders, version, kind, startedAt,
    ...(found.silent ? { runError: "Not responding" } : await readRuns(url, token, probe)) };
};

/** Address and access token of a discovered host, for the process that opens a session there. */
export const discoveredHostAccess = async (pid: number, root = ragentsDataRoot(), probe = fetch): Promise<{ url: string; token: string | undefined } | undefined> => {
  const directory = registry(root, false);
  const found = directory === undefined ? undefined : await readEntry(path.join(directory, `${pid}.json`), probe);
  return found && { url: found.entry.url, token: found.entry.token };
};

/** Node exposes neither file owner SIDs nor ACLs. Check all Windows records in one pass. */
const registryFiles = async (directory: string): Promise<string[]> => {
  if (process.platform !== "win32") return readdirSync(directory);
  const powershell = path.join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = `
    $ErrorActionPreference = 'Stop'
    $sid = [System.Security.Principal.SecurityIdentifier]
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($user, 'S-1-5-18', 'S-1-5-32-544')
    Get-ChildItem -LiteralPath . -File -Filter '*.json' | ForEach-Object {
      $acl = Get-Acl -LiteralPath $_.FullName -ErrorAction SilentlyContinue
      if ($acl -and $acl.GetOwner($sid).Value -eq $user) {
        $others = $acl.GetAccessRules($true, $true, $sid) | Where-Object {
          $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $trusted
        }
        if (!$others) { $_.Name }
      }
    }`;
  const { stdout } = await promisify(execFile)(powershell, ["-NonInteractive", "-NoProfile", "-Command", script],
    { cwd: directory, windowsHide: true, timeout: 5000 });
  return stdout.split(/\r?\n/);
};

/** onHost receives each host as soon as it answered, so a slow one does not hold back the others. */
export const discoverHosts = async (exclude: readonly number[] = [], root = ragentsDataRoot(), probe = fetch,
  onHost?: (host: DiscoveredHost) => void): Promise<DiscoveredHost[]> => {
  const directory = registry(root, false);
  if (!directory) return [];
  const files = (await registryFiles(directory)).filter((file) => /^[1-9]\d*\.json$/.test(file) && !exclude.includes(Number(file.slice(0, -5))));
  const found = await Promise.all(files.map(async (file) => {
    try {
      const host = await inspect(path.join(directory, file), probe);
      if (host) onHost?.(host);
      return host;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`Cannot read local host record ${file}`);
      return undefined;
    }
  }));
  return found.filter((entry) => entry !== undefined);
};
