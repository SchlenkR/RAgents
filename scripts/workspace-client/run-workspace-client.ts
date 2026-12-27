import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBundledTools } from "../../packages/workspace-executor/src/bundled-tools.ts";
import { ownHome } from "../../packages/workspace-executor/src/tools.ts";
import { exitWorkspaceProcess, watchOwnerLifetime } from "../../packages/workspace-executor/src/owner-lifetime.mjs";
import { isCheckout } from "../../apps/server/src/host-web.ts";
import { hostRoot, readPackageVersion } from "../../apps/server/src/host-version.ts";
import { callerDirectory } from "../../apps/server/src/profile-target.ts";
import { coreContracts } from "../../apps/server/src/api/contracts.ts";
import { ensureHostLinks } from "../package/host-links.mjs";
import { ensureHostPackage, hostNode, matchingHostVersion, runHostCommand } from "../package/host-package.ts";
import { workspaceClientTransport } from "../../plugins/ragents.workspace/client/transport.ts";
import { WorkspaceClient, workstationRunsDirectory } from "../../plugins/ragents.workspace/client/workspace-client.ts";

const usage = (): string => `Usage: ragents workspace-client <server-url> [folder ...] [--id <id>] [--label <name>] [--detached] [--allow-full-access]
Registers the folders as a workspace and executes commands with the same tools as VS Code.
Auto and full access are refused unless --allow-full-access explicitly permits them on this machine.
Without folders the current directory applies. Tools are provisioned before registration.
The npm package includes ripgrep and, on Windows, Bash. In a checkout run pnpm bundle:rg
(and pnpm bundle:bash on Windows) first.
Set RAGENTS_TOKEN for an existing session or RAGENTS_USER and RAGENTS_PASSWORD for automatic
sign-in and renewal. Credentials belong only in the environment.
By default closing stdin, the terminal, or the owning process ends the client and its children.
--detached explicitly opts out of terminal and parent ownership for nohup or a service manager;
SIGINT and SIGTERM still stop it. It does not daemonize the process.
In every mode the client ends when a registered folder disappears or the server stays
unreachable for 30 minutes.`;

export interface WorkspaceClientArguments {
  readonly detached: boolean;
  readonly allowFullAccess: boolean;
  readonly serverUrl: string;
  readonly folders: readonly string[];
  readonly id: string | undefined;
  readonly label: string | undefined;
}

export const parseArguments = (argv: readonly string[]): WorkspaceClientArguments => {
  const folders: string[] = [];
  let detached = false;
  let allowFullAccess = false;
  let serverUrl: string | undefined;
  let id: string | undefined;
  let label: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--allow-full-access") { allowFullAccess = true; continue; }
    if (argument === "--detached") { detached = true; continue; }
    if (argument === "--id" || argument === "--label") {
      const value = argv[index + 1];
      if (!value || value.startsWith("-")) throw new Error(`${argument} needs a value.\n${usage()}`);
      if (argument === "--id") id = value;
      else label = value;
      index += 1;
      continue;
    }
    if (argument.startsWith("-")) throw new Error(`Unknown argument: ${argument}\n${usage()}`);
    if (serverUrl === undefined) serverUrl = argument;
    else folders.push(argument);
  }
  if (!serverUrl) throw new Error(`The server address is missing.\n${usage()}`);
  if (id !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new Error("--id needs 8 to 64 characters from A-Z, a-z, 0-9, _ and -.");
  return { serverUrl, folders, id, label, detached, allowFullAccess };
};

export const UNREACHABLE_LIMIT_MS = 30 * 60_000;

export interface WorkspaceLifetimeOptions {
  readonly folders: readonly string[];
  readonly onStatus: (listener: (status: { readonly kind: string }) => void) => () => void;
  readonly onStop: (code: number, reason: string) => void;
  readonly unreachableLimitMs?: number;
  readonly intervalMs?: number;
  readonly now?: () => number;
  readonly isDirectory?: (folder: string) => boolean;
}

/** Ends a client whose folders are gone or whose server stayed unreachable too long, with or without --detached. */
export const watchWorkspaceLifetime = ({
  folders, onStatus, onStop, unreachableLimitMs = UNREACHABLE_LIMIT_MS, intervalMs = 10_000, now = Date.now,
  isDirectory = (folder) => statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true,
}: WorkspaceLifetimeOptions): (() => void) => {
  let reachedAt = now();
  let connected = false;
  let stopped = false;
  const unsubscribe = onStatus((status) => {
    connected = status.kind === "connected";
    if (connected) reachedAt = now();
  });
  const timer = setInterval(() => check(), intervalMs);
  timer.unref();
  const release = (): void => {
    clearInterval(timer);
    unsubscribe();
  };
  const stop = (code: number, reason: string): void => {
    if (stopped) return;
    stopped = true;
    release();
    onStop(code, reason);
  };
  const check = (): void => {
    const missing = folders.find((folder) => !isDirectory(folder));
    if (missing) return stop(0, `workspace folder removed: ${missing}`);
    if (connected) reachedAt = now();
    else if (now() - reachedAt >= unreachableLimitMs) stop(1, `server unreachable for ${Math.round(unreachableLimitMs / 60_000)} minutes`);
  };
  return release;
};

/** A stable id per machine and folder set, so the server recognizes the same workspace again. */
export const workspaceClientId = (host: string, folders: readonly string[]): string =>
  `cli-${createHash("sha256").update([host, ...folders].join("\n")).digest("hex").slice(0, 32)}`;

/** Folders are resolved from the caller; pnpm and the bin command start the script in apps/server. */
export const resolvedFolders = (folders: readonly string[], caller = callerDirectory()): string[] => {
  const resolved = (folders.length > 0 ? folders : [caller]).map((folder) => path.resolve(caller, folder));
  for (const folder of resolved) {
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a directory: ${folder}`);
  }
  return resolved;
};

export const workstationHostStorage = (environment: NodeJS.ProcessEnv = process.env): string => {
  const own = ownHome(environment);
  if (own !== undefined) return path.join(own, "workspace", "hosts");
  const cache = process.platform === "win32" ? environment.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local")
    : process.platform === "darwin" ? path.join(homedir(), "Library", "Caches")
    : environment.XDG_CACHE_HOME ?? path.join(homedir(), ".cache");
  return path.join(cache, "ragents");
};

export const selectWorkspaceHost = async (
  transport: ReturnType<typeof workspaceClientTransport>, root: string, environment: NodeJS.ProcessEnv,
  log: (line: string) => void, storage = workstationHostStorage(environment),
): Promise<string> => {
  const server = await transport.rpc.call(coreContracts.plugins.bootstrap, {});
  if (!server.version) throw new Error("The server reports no RAgents version. Update the server before registering this workstation.");
  if (readPackageVersion(root) === server.version) return root;
  return matchingHostVersion(await ensureHostPackage(storage, server.version, environment, log, {
    download: server.hostPackage, fetch: (path, init) => transport.fetch(path, init),
  }), server.version);
};

const main = async (): Promise<void> => {
  const parsed = parseArguments(process.argv.slice(2));
  let stopping: Promise<void> | undefined;
  const stop = (code: number, reason: string): Promise<void> => stopping ??= (async () => {
    console.log(`== Stopping workspace: ${reason}`);
    const force = setTimeout(() => exitWorkspaceProcess(code || 1), 15_000);
    try {
      await client.unregister();
      transport.rpc.close();
    } finally {
      clearTimeout(force);
      exitWorkspaceProcess(code);
    }
  })();
  const releaseOwner = watchOwnerLifetime({
    detached: parsed.detached,
    parents: [process.ppid, ...process.env.RAGENTS_WORKSPACE_OWNER_PID ? [Number(process.env.RAGENTS_WORKSPACE_OWNER_PID)] : []],
    stdin: process.send ? null : process.stdin,
    onStop: (reason) => { void stop(0, reason); },
  });
  process.on("message", (message: unknown) => {
    if (typeof message === "object" && message !== null && (message as { type?: string }).type === "workspace-stop") void stop(0, "owner stopped");
  });
  const folders = resolvedFolders(parsed.folders);
  const host = hostname();
  const identity = {
    id: parsed.id ?? workspaceClientId(host, folders),
    label: parsed.label ?? `${host} (${path.basename(folders[0]!)})`,
    hostname: host,
    platform: process.platform,
    folders,
    runsDirectory: workstationRunsDirectory(),
  };
  const transport = workspaceClientTransport(parsed.serverUrl, process.env.RAGENTS_TOKEN);
  const releaseWorkspace = watchWorkspaceLifetime({
    folders,
    onStatus: (listener) => transport.rpc.onStatus(listener),
    onStop: (code, reason) => { void stop(code, reason); },
  });
  process.once("exit", releaseWorkspace);
  const root = hostRoot();
  const tools = resolveBundledTools({ root: isCheckout(root) ? path.join(root, "apps/vscode") : root, distribution: isCheckout(root) ? "extension" : "package" });
  const client = new WorkspaceClient(transport, identity, {
    hostRoot,
    prepareHost: async (report) => {
      report({ kind: "step", detail: "Selecting workstation host ..." });
      const selected = await selectWorkspaceHost(transport, root, process.env, console.log);
      ensureHostLinks(selected);
      report({ kind: "step", detail: "Provisioning workstation tools ..." });
      await runHostCommand(hostNode(selected, process.env), ["--import", "tsx", "../../scripts/provision/run-provision.ts", "--workspace"], path.join(selected, "apps/server"), process.env, console.log)
        .catch((cause: unknown) => console.error(`== Workspace tools: ${cause instanceof Error ? cause.message : String(cause)}`));
      return selected;
    },
    version: readPackageVersion(root),
    fullAccess: () => parsed.allowFullAccess ? "allow" : "deny",
    ...tools,
    onExecuted: ({ runId, operation, durationMs, error }) =>
      console.log(`== ${runId.slice(0, 8)} ${operation} ${durationMs} ms ${error ?? "ok"}`),
  });
  console.log(`== Workspace ${identity.label} (${identity.id})`);
  for (const folder of folders) console.log(`== Folder ${folder}`);
  process.send?.({ type: "workspace-ready" });
  console.log(`== Server ${parsed.serverUrl}`);
  const workspace = client;
  workspace.onChange(() => {
    const status = workspace.status;
    console.log(status.kind === "failed" ? `== Registration failed: ${status.message}` : `== State ${status.kind}`);
    if (status.kind === "failed" && !stopping && (status.mismatch || transport.rpc.status.kind === "unauthorized")) void stop(1, "registration or sign-in failed");
  });
  await workspace.register();
  if (stopping) return;
  if (workspace.status.kind !== "registered") return stop(1, "registration failed");
  console.log("== Registered; Ctrl-C ends the workspace");
  process.once("exit", releaseOwner);
};

const moduleUrl: string | undefined = import.meta.url;
if (moduleUrl && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(moduleUrl)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    exitWorkspaceProcess(1);
  });
}
