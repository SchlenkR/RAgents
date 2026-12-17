import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { processAlive } from "@ragents/engine/src/runtime/owner-lock.ts";
import type { ListedSession } from "./chat-handler.js";
import { ragentsDataRoot } from "./data-directory.js";
import { hostPidAt, loopbackUrl, readPrivateRecord, removeIfUnchanged, writePrivateRecord } from "./host-record.js";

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

export interface DiscoveredHost extends Omit<Entry, "token"> {
  runningTurns?: number;
  runs?: { title: string; state: string; lastActivity: number }[];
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

const inspect = async (file: string, probe: typeof fetch): Promise<DiscoveredHost | undefined> => {
  const text = readPrivateRecord(file);
  if (text === undefined) return;
  let entry: Entry;
  try {
    entry = JSON.parse(text);
  } catch {
    removeIfUnchanged(file, text);
    return;
  }
  if (!entry || typeof entry.url !== "string" || (entry.token !== undefined && typeof entry.token !== "string")
    || path.basename(file) !== `${entry.pid}.json` || !processAlive(entry.pid)
    || !loopbackUrl(entry.url) || typeof entry.profile !== "string" || typeof entry.dataDirectory !== "string"
    || !Array.isArray(entry.folders) || !entry.folders.every((folder) => typeof folder === "string")
    || !["vscode", "cli", "server"].includes(entry.kind) || typeof entry.version !== "string" || typeof entry.startedAt !== "string"
    || await hostPidAt(entry.url, probe) !== entry.pid) {
    removeIfUnchanged(file, text);
    return;
  }
  const { pid, url, profile, dataDirectory, folders, version, kind, startedAt, token } = entry;
  const host: DiscoveredHost = { pid, url, profile, dataDirectory, folders, version, kind, startedAt };
  try {
    const response = await probe(`${url}/rpc`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4_000),
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", method: "ragents.runs.list", params: {}, id: 1 }),
    });
    const result = response.ok ? (await response.json() as { result?: ListedSession[] }).result : undefined;
    if (Array.isArray(result) && result.every((run) => typeof run?.title === "string" && typeof run.state === "string"
      && Number.isFinite(new Date(run.updatedAt).getTime()))) {
      host.runs = result.map((run) => ({ title: run.title, state: run.locked ? "locked" : run.state, lastActivity: run.updatedAt }));
      if (result.every((run) => Number.isSafeInteger(run.runningTurns) || run.runningTurns === undefined && !run.running && run.state !== "running"))
        host.runningTurns = result.reduce((sum, run) => sum + (run.runningTurns ?? 0), 0);
    }
  } catch {
    // An unavailable or restricted run list does not invalidate a healthy host.
  }
  return host;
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

export const discoverHosts = async (exclude: readonly number[] = [], root = ragentsDataRoot(), probe = fetch): Promise<DiscoveredHost[]> => {
  const directory = registry(root, false);
  if (!directory) return [];
  const files = (await registryFiles(directory)).filter((file) => /^[1-9]\d*\.json$/.test(file) && !exclude.includes(Number(file.slice(0, -5))));
  const found = await Promise.all(files.map(async (file) => {
    try {
      return await inspect(path.join(directory, file), probe);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`Cannot read local host record ${file}`);
      return undefined;
    }
  }));
  return found.filter((entry) => entry !== undefined);
};
