import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { NativeTypeScriptRequest, PluginContext, ToolScope } from "@ragents/engine";
import { COMMAND_OPERATIONS, ruleAllowsPath, WORKSPACE_EXECUTOR_VERSION, type CommandResult, type WorkspaceExecutor } from "@ragents/workspace-executor";
import { scriptProgram } from "../../../packages/ragents/tests/native-executor.ts";
import { NodeTypeScriptExecutor } from "../src/plugin-support/native-typescript-executor.ts";
import { PROCESS_SANDBOX_DEFAULT_NETWORK, ServerProcessSandbox, type RunSandboxFolders } from "../src/plugin-support/process-sandbox.ts";
import { projectSourceFiles } from "../src/plugin-support/actor-programs/app-project.ts";
import { WorkspaceSandboxHost } from "../src/plugin-support/workspace-sandbox-host.ts";
import type { SandboxFolder, SessionWorkspace } from "../src/ragents/workspace-runtime.ts";

const supported = process.platform === "darwin" || process.platform === "linux";

const SANDBOX_OFF = 'SANDBOX: "off" in the section acme.workspace';

test("an isolated process has no proxy escape and exposes only runtime paths outside its own package", async () => {
  const sandbox = new ServerProcessSandbox({ network: ["*"], serverAddress: "http://127.0.0.1:8080", dataDirectory: tmpdir(), disableSetting: SANDBOX_OFF, platform: "darwin" });
  const wrapped = await sandbox.forRun({ isolated: true, writable: ["/tmp/job"], readable: ["/tmp/runtime-libraries"], temporary: "/tmp/job/.tmp" })
    .wrap({ command: process.execPath, args: ["/tmp/job/server.mjs"] });
  const profile = wrapped.args.join(" ");
  assert.match(profile, /deny file-read\*/);
  assert.match(profile, /System\/Library/);
  assert.doesNotMatch(profile, /subpath "\/System"|subpath "\/usr"|subpath "\/private\/etc"/);
  assert.doesNotMatch(profile, /allow network-outbound|HTTP_PROXY=|HTTPS_PROXY=/);
  assert.match(profile, /job\/server.mjs/);
});

test("job process context grants only its package and build and keeps temporary files out of source snapshots", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "ragents-job-context-"));
  const target = path.join(base, "storage with spaces");
  const root = path.join(base, "data-link");
  await mkdir(target);
  await symlink(target, root, "junction");
  const own = path.join(root, "package");
  const build = path.join(root, "build");
  const libraries = path.join(root, "libraries");
  await Promise.all([own, build, libraries].map((directory) => mkdir(directory)));
  let policy: RunSandboxFolders | undefined;
  const workspace: SessionWorkspace = {
    cwd: root,
    hostSandbox: { home: root, readOnlyRoots: [] },
    currentRoot: async () => root,
    runOperation: (work) => work(),
  };
  const unused = async (): Promise<never> => { throw new Error("The fixture provides its workspace."); };
  const host = new WorkspaceSandboxHost({
    contributorName: "test.workspace",
    contributions: [],
    workspaceFor: async () => workspace,
    identFor: unused,
    homeFor: unused,
    skillPaths: unused,
    isolatedProcessSandboxFor: async () => ({ forRun: (folders) => {
      policy = folders;
      return { wrap: async (launch) => launch };
    } }),
  });
  try {
    const context = await host.isolatedProcessContextFor("job", [own, build], [libraries]);
    assert.deepEqual(policy?.writable, await Promise.all([own, build].map((entry) => realpath(entry))));
    assert.deepEqual(policy?.readable, [await realpath(libraries)]);
    assert.equal(policy?.isolated, true);
    assert.equal(context.cwd, await realpath(own));
    assert.equal(context.root, context.cwd);
    assert.equal(context.home, context.cwd);
    assert.equal(context.env.HOME, context.cwd);
    assert.equal(context.env.USERPROFILE, context.cwd);
    assert.equal(context.env.TMPDIR, await realpath(path.join(own, ".build", "tmp")));
    assert.equal(context.env.TMP, context.env.TMPDIR);
    assert.equal(context.env.TEMP, context.env.TMPDIR);
    assert.equal(context.env.CLAUDE_CODE_TMPDIR, context.env.TMPDIR);
    assert.equal(context.env.RAGENTS_API_TOKEN, undefined);
    await writeFile(path.join(context.env.TMPDIR!, "cache.txt"), "temporary data");
    assert.deepEqual(await projectSourceFiles(own), []);
  } finally { await host.shutdownAll(); await rm(base, { recursive: true, force: true }); }
});

test("an own home outside the user's folder stays closed for agents", async () => {
  process.env.RAGENTS_HOME = "/srv/acme/ragents";
  try {
    const environment = { PATH: `${path.join(homedir(), ".local/bin")}${path.delimiter}/usr/bin` };
    const sandbox = new ServerProcessSandbox({ network: [], serverAddress: undefined, dataDirectory: "/srv/acme/data", disableSetting: SANDBOX_OFF, platform: "darwin", environment });
    const { rule } = sandbox.forRun({ writable: ["/srv/acme/job"], readable: [], temporary: "/srv/acme/job/tmp" });
    assert.ok(rule!.blocked.includes("/srv/acme/ragents"));
    assert.equal(ruleAllowsPath(rule!, path.join(homedir(), ".local/share/ragents/hosts/42.json"), "read"), false);
    await sandbox.stop();
  } finally { delete process.env.RAGENTS_HOME; }
});

test("sandbox policies resolve executable and temporary symlinks and reject broken targets", { skip: !supported }, async () => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ragents-sandbox-paths-")));
  const target = path.join(base, "package with spaces");
  const alias = path.join(base, "package-link");
  const executable = path.join(base, "node-link");
  await mkdir(target);
  await symlink(target, alias, "dir");
  await symlink(process.execPath, executable);
  const sandbox = new ServerProcessSandbox({ network: [], serverAddress: undefined, dataDirectory: alias, disableSetting: SANDBOX_OFF, platform: "darwin" });
  try {
    const launch = await sandbox.forRun({ isolated: true, writable: [alias], readable: [], temporary: path.join(alias, "new", "tmp") })
      .wrap({ command: executable, args: [path.join(target, "server.mjs"), "literal argument with spaces"] });
    assert.ok(launch.args[1]!.includes(`TMPDIR=${path.join(target, "new", "tmp")}`));
    assert.ok(launch.args[1]!.includes(await realpath(process.execPath)));
    assert.ok(launch.args[1]!.includes("'literal argument with spaces'"));
    assert.ok(!launch.args[1]!.includes(alias));
    assert.ok(!launch.args[1]!.includes(executable));
    const broken = path.join(base, "broken");
    await symlink(path.join(base, "missing"), broken);
    assert.throws(() => sandbox.forRun({ writable: [], readable: [], temporary: path.join(broken, "tmp") }), /ENOENT/);
    const loop = path.join(base, "loop");
    await symlink(loop, loop);
    assert.throws(() => sandbox.forRun({ writable: [], readable: [], temporary: path.join(loop, "tmp") }), /ELOOP/);
  } finally { await sandbox.stop(); await rm(base, { recursive: true, force: true }); }
});

test("a platform without a sandbox aborts with the setting that the owning plugin names for turning it off", () => {
  for (const platform of ["win32", "freebsd"] as const) {
    assert.throws(() => new ServerProcessSandbox({ network: [], serverAddress: undefined, dataDirectory: tmpdir(), disableSetting: SANDBOX_OFF, platform }),
      (error: unknown) => error instanceof Error && error.message.includes(SANDBOX_OFF) && !error.message.includes("ragents."), platform);
  }
});

const listening = async (text: string): Promise<{ server: Server; address: string }> => {
  const server = createServer((_request, response) => response.end(text));
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, address: `http://127.0.0.1:${address.port}` };
};

const closed = (server: Server): Promise<void> => new Promise((resolve) => {
  server.closeAllConnections();
  server.close(() => resolve());
});

/** A data folder like that of a server with users: a user's global coordinator and the journal of a foreign run. */
const coordinatorFixture = async (network: readonly string[] = PROCESS_SANDBOX_DEFAULT_NETWORK, linked = false) => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ragents-process-sandbox-")));
  const data = linked ? path.join(base, "data-link") : base;
  if (linked) {
    const target = path.join(base, "data with spaces");
    await mkdir(target);
    await symlink(target, data, "dir");
  }
  const foreignJournal = path.join(data, "runs", "foreign-run", "journal.jsonl");
  await mkdir(path.dirname(foreignJournal), { recursive: true });
  await writeFile(foreignJournal, '{"secret":"foreign history"}\n');
  const storage = (runId: string): string => path.join(data, "sessions", runId);
  const cwd = path.join(storage("coordinator"), "plugins", "ragents.overseer", "workspace");
  await mkdir(cwd, { recursive: true });
  const allowed = await listening("own server");
  const forbidden = await listening("foreign service");
  const processSandbox = new ServerProcessSandbox({ network, serverAddress: allowed.address, dataDirectory: data, disableSetting: SANDBOX_OFF });
  try { await processSandbox.start(); }
  catch (error) {
    await Promise.all([closed(allowed.server), closed(forbidden.server)]);
    await rm(base, { recursive: true, force: true });
    throw error;
  }
  const workspace: SessionWorkspace = {
    cwd,
    hostSandbox: { home: cwd, readOnlyRoots: [] },
    currentRoot: async () => cwd,
    runOperation: (operation) => operation(),
  };
  const unused = async (): Promise<never> => { throw new Error("The coordinator determines its workspace itself"); };
  const host = new WorkspaceSandboxHost({
    contributorName: "test.workspace", contributions: [],
    workspaceFor: async () => workspace,
    identFor: unused,
    homeFor: unused,
    skillPaths: unused,
    storageRootFor: storage,
    processSandbox,
  });
  const native = new NodeTypeScriptExecutor({
    directoryFor: (runId) => path.join(storage(runId), "native-programs"),
    serverProcessContextFor: (runId) => host.serverProcessContextFor(runId),
    isolatedProcessContextFor: (runId, directories, readable) => host.isolatedProcessContextFor(runId, directories, readable),
  });
  const tools = await host.workspaceTools().tools({ runId: "coordinator" } as PluginContext);
  const bash = async (command: string): Promise<string> => {
    const tool = tools.find((entry) => entry.name === "bash");
    assert.ok(tool);
    return String(await tool.run({ signal: new AbortController().signal, caller: { runId: "coordinator", actorId: "coordinator", turnId: null } } as ToolScope, "test-bash", { command, timeout: 30_000 } as never));
  };
  const snippet = async (source: string, directory?: string, isolated = true): Promise<unknown> => {
    const request: NativeTypeScriptRequest = {
      program: scriptProgram(source),
      input: {},
      ...(directory ? { cwd: directory, ...(isolated ? { isolated: true } : {}) } : {}),
      context: { runId: "coordinator", invocationId: "sandbox", invocationKind: "tool", principal: { id: "coordinator", kind: "agent" }, capabilities: [] },
    };
    const outcome = await native.execute(request, { call: async () => { throw new Error("no capability"); }, log: () => undefined });
    return outcome.result;
  };
  return {
    data, cwd, foreignJournal, allowed, forbidden, host, bash, snippet,
    close: async () => {
      await native.shutdown();
      await host.shutdownAll();
      await processSandbox.stop();
      await Promise.all([closed(allowed.server), closed(forbidden.server)]);
      await rm(base, { recursive: true, force: true });
    },
  };
};

test("isolated and ordinary managed programs use real paths through linked data and package folders with spaces", { skip: !supported, timeout: 60000 }, async () => {
  const f = await coordinatorFixture([], true);
  try {
    const own = path.join(f.cwd, "package with spaces");
    const alias = path.join(f.cwd, "package-link");
    await mkdir(own);
    await symlink(own, alias, "dir");
    const source = `import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
export const handle = async () => {
  const temporary = path.join(process.env.TMPDIR, "probe.txt");
  await writeFile(temporary, "temporary data");
  await writeFile("output.txt", "package data");
  return { cwd: process.cwd(), temporary: process.env.TMPDIR, runner: process.argv[1], module: import.meta.url, text: await readFile(temporary, "utf8") };
};`;
    for (const isolated of [true, false]) {
      const result = await f.snippet(source, alias, isolated) as { cwd: string; temporary: string; runner: string; module: string; text: string };
      assert.equal(result.cwd, await realpath(own));
      assert.equal(result.temporary, await realpath(isolated ? path.join(own, ".build", "tmp") : path.join(f.data, "sessions", "coordinator", "tmp")));
      assert.equal(result.runner, await realpath(result.runner));
      assert.ok(result.runner.startsWith(`${await realpath(f.data)}${path.sep}`));
      assert.match(result.module, /data%20with%20spaces/);
      assert.equal(result.text, "temporary data");
      assert.equal(await readFile(path.join(own, "output.txt"), "utf8"), "package data");
    }
    assert.match(await f.bash('printf "%s\\n" "$HOME" "$TMPDIR"; echo workspace-ok'), /data with spaces[\s\S]*workspace-ok/);
  } finally { await f.close(); }
});

test("an isolated job process cannot directly reach another package, a journal or even the allowed host", { skip: !supported, timeout: 60000 }, async () => {
  const f = await coordinatorFixture();
  try {
    const own = path.join(f.cwd, "job");
    const neighbor = path.join(f.cwd, "neighbor.txt");
    await mkdir(own);
    await writeFile(neighbor, "another package");
    const result = await f.snippet(`import { readFile, writeFile } from "node:fs/promises";
export const handle = async () => {
  await writeFile(${JSON.stringify(path.join(own, "output.txt"))}, "own package");
  const forbidden = await Promise.all(${JSON.stringify([f.foreignJournal, neighbor])}.map((file) => readFile(file, "utf8").then(() => "reached", () => "denied")));
  const network = await fetch(${JSON.stringify(f.allowed.address)}, { signal: AbortSignal.timeout(1000) }).then(() => "reached", () => "denied");
  return { forbidden, network, token: process.env.RAGENTS_API_TOKEN ?? null };
};`, own);
    assert.deepEqual(result, { forbidden: ["denied", "denied"], network: "denied", token: null });
    assert.equal(await readFile(path.join(own, "output.txt"), "utf8"), "own package");
  } finally { await f.close(); }
});

test("bash of the global coordinator cannot read a foreign journal but writes its own workspace", { skip: !supported, timeout: 60_000 }, async () => {
  const f = await coordinatorFixture();
  try {
    const denied = await f.bash(`cat ${JSON.stringify(f.foreignJournal)}`);
    assert.doesNotMatch(denied, /foreign history/);
    assert.match(denied, /Operation not permitted|No such file or directory/);
    assert.match(await f.bash(`ls ${JSON.stringify(path.join(f.data, "runs"))} 2>&1; echo listed`), /listed/);
    assert.doesNotMatch(await f.bash(`ls ${JSON.stringify(path.join(f.data, "runs"))} 2>&1`), /foreign-run/);
    assert.match(await f.bash(`ls ${JSON.stringify(homedir())} 2>&1`), process.platform === "linux"
      ? /Operation not permitted|No such file or directory|^\(no output\)$/
      : /Operation not permitted|No such file or directory/);
    assert.match(await f.bash(`echo tampered > ${JSON.stringify(f.foreignJournal)} 2>&1; echo done`), /done/);
    assert.equal(await readFile(f.foreignJournal, "utf8"), '{"secret":"foreign history"}\n');
    assert.match(await f.bash("echo written > own.txt && cat own.txt && touch \"$TMPDIR/scratch\" && echo temp-ok"), /written\s+temp-ok/);
    assert.match(await f.bash('test "$CLAUDE_CODE_TMPDIR" = "$TMPDIR" && touch "$CLAUDE_CODE_TMPDIR/claude-scratch" && echo claude-temp-ok'), /claude-temp-ok/);
    assert.equal(await readFile(path.join(f.cwd, "own.txt"), "utf8"), "written\n");
    const result = await f.host.execute("coordinator", COMMAND_OPERATIONS.run, { program: "cat", args: [f.foreignJournal], timeoutMs: 10_000 }) as CommandResult;
    assert.notEqual(result.exitCode, 0);
    assert.doesNotMatch(result.stdout, /foreign history/);
  } finally { await f.close(); }
});

test("a TypeScript snippet of the global coordinator cannot read a foreign journal but writes its own workspace", { skip: !supported, timeout: 60_000 }, async () => {
  const f = await coordinatorFixture();
  try {
    const read = await f.snippet(`import { readFile } from "node:fs/promises";
export const handle = () => readFile(${JSON.stringify(f.foreignJournal)}, "utf8").then((text) => "read: " + text, (error) => "denied: " + error.code);`);
    assert.match(String(read), /^denied: (EPERM|ENOENT)$/);
    const written = await f.snippet(`import { readFile, writeFile } from "node:fs/promises";
export const handle = async () => { await writeFile("snippet.txt", "from snippet"); return readFile("snippet.txt", "utf8"); };`);
    assert.equal(written, "from snippet");
    assert.equal(await readFile(path.join(f.cwd, "snippet.txt"), "utf8"), "from snippet");
  } finally { await f.close(); }
});

test("network calls outside the allowlist fail, the own server stays reachable", { skip: !supported, timeout: 60_000 }, async () => {
  const f = await coordinatorFixture([]);
  try {
    assert.match(await f.bash(`curl --silent --show-error --max-time 10 ${f.allowed.address}`), /own server/);
    const blocked = await f.bash(`curl --silent --show-error --max-time 10 ${f.forbidden.address}`);
    assert.doesNotMatch(blocked, /foreign service/);
    assert.match(blocked, /blocked by network allowlist/);
    const fetched = await f.snippet(`export const handle = async () => {
  const allowed = await fetch(${JSON.stringify(f.allowed.address)}).then((response) => response.text());
  const blocked = await fetch(${JSON.stringify(f.forbidden.address)}).then((response) => response.status === 200 ? "reached" : "rejected " + response.status, () => "rejected");
  return allowed + " / " + blocked;
};`);
    assert.match(String(fetched), /^own server \/ rejected/);
  } finally { await f.close(); }
});

test("public web access keeps private services blocked and the own server reachable", { skip: !supported, timeout: 60_000 }, async () => {
  const f = await coordinatorFixture();
  try {
    assert.match(await f.bash(`curl --silent --show-error --max-time 10 ${f.allowed.address}`), /own server/);
    for (const address of [f.forbidden.address, f.forbidden.address.replace("127.0.0.1", "localhost")]) {
      const blocked = await f.bash(`curl --silent --show-error --max-time 10 ${address}`);
      assert.doesNotMatch(blocked, /foreign service/);
      assert.match(blocked, /blocked by network allowlist/);
    }
    const fetched = await f.snippet(`export const handle = async () => {
  const allowed = await fetch(${JSON.stringify(f.allowed.address)}).then((response) => response.text());
  const blocked = await fetch(${JSON.stringify(f.forbidden.address)}).then((response) => response.status === 200 ? "reached" : "rejected " + response.status, () => "rejected");
  return allowed + " / " + blocked;
};`);
    assert.match(String(fetched), /^own server \/ rejected/);
  } finally { await f.close(); }
});

test("sandboxed git uses a linked worktree with or without a declared common folder", { skip: !supported, timeout: 120_000 }, async () => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ragents-sandbox-worktree-")));
  const data = path.join(base, "data");
  const repository = path.join(base, "repository");
  const worktree = path.join(base, "worktree");
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=Example", "-c", "user.email=example@example.invalid", ...args], { cwd, encoding: "utf8" });
  await mkdir(repository, { recursive: true });
  git(repository, "init", "-q", "-b", "main");
  await writeFile(path.join(repository, "README.md"), "Hello\n");
  git(repository, "add", "README.md");
  git(repository, "commit", "-q", "-m", "Start");
  git(repository, "worktree", "add", "-q", "-b", "run/worktree", worktree);
  const common = path.resolve(worktree, git(worktree, "rev-parse", "--git-common-dir").trim());
  assert.equal(common, path.join(repository, ".git"));
  const storage = (runId: string): string => path.join(data, "sessions", runId);
  const processSandbox = new ServerProcessSandbox({ network: [], serverAddress: undefined, dataDirectory: data, disableSetting: SANDBOX_OFF });
  await processSandbox.start();
  const folders: Readonly<Record<string, readonly SandboxFolder[]>> = { undeclared: [], declared: [{ directory: common, access: "write" }] };
  const host = new WorkspaceSandboxHost({
    contributorName: "test.workspace", contributions: [],
    workspaceFor: async (runId) => ({
      cwd: worktree, currentRoot: async () => worktree, runOperation: (operation) => operation(), sandboxFolders: folders[runId] ?? [],
    }),
    identFor: async () => undefined,
    homeFor: async (runId) => {
      await mkdir(path.join(storage(runId), "home"), { recursive: true });
      return { home: path.join(storage(runId), "home") };
    },
    skillPaths: async () => [],
    storageRootFor: storage,
    processSandbox,
  });
  const bash = async (runId: string, command: string): Promise<string> => {
    const result = await host.execute(runId, "bash", { command: `${command} 2>&1; echo "exit=$?"`, timeout: 60_000 }) as { content: Array<{ text?: string }> };
    return result.content.map((part) => part.text ?? "").join("\n");
  };
  const commit = 'echo new > new.txt && git add new.txt && git -c user.name=Example -c user.email=example@example.invalid commit -q -m "From the sandbox"';
  try {
    for (const runId of ["undeclared", "declared"]) {
      assert.match(await bash(runId, "git status --short --branch"), /## run\/worktree[\s\S]*exit=0/);
    }
    assert.match(await bash("undeclared", commit), /exit=0/);
    assert.match(git(repository, "log", "--format=%s", "run/worktree"), /^From the sandbox$/m);
  } finally {
    await host.shutdownAll();
    await processSandbox.stop();
    await rm(base, { recursive: true, force: true });
  }
});

test("a bash of a workstation run with an alias as cwd runs on the server in the sandbox of that run", { skip: !supported, timeout: 60_000 }, async () => {
  const data = await realpath(await mkdtemp(path.join(tmpdir(), "ragents-sandbox-server-roots-")));
  const foreignJournal = path.join(data, "runs", "foreign-run", "journal.jsonl");
  const actors = path.join(data, "sessions", "remote", "plugins", "ragents.actor-programs", "actors");
  const storage = (runId: string): string => path.join(data, "sessions", runId);
  await Promise.all([path.dirname(foreignJournal), actors, path.join(storage("remote"), "home"), path.join(storage("remote"), "server")]
    .map((directory) => mkdir(directory, { recursive: true })));
  await writeFile(foreignJournal, '{"secret":"foreign history"}\n');
  const workstationCalls: string[] = [];
  const workstation: WorkspaceExecutor = {
    version: WORKSPACE_EXECUTOR_VERSION,
    execute: async (_runId, operation) => {
      workstationCalls.push(operation);
      return { content: [{ type: "text", text: "on the workstation" }] };
    },
    stopRun: async () => undefined,
    shutdown: async () => undefined,
  };
  const processSandbox = new ServerProcessSandbox({ network: [], serverAddress: undefined, dataDirectory: data, disableSetting: SANDBOX_OFF });
  await processSandbox.start();
  const remote = (): Promise<string> => Promise.reject(new Error("The workspace is on the workstation"));
  const host = new WorkspaceSandboxHost({
    contributorName: "test.workspace", contributions: [],
    workspaceFor: async () => ({ cwd: "/workstation/project", currentRoot: remote, runOperation: (operation) => operation() }),
    identFor: async () => undefined,
    homeFor: async (runId) => ({ home: path.join(storage(runId), "home") }),
    skillPaths: async () => [],
    storageRootFor: storage,
    executorFor: async () => workstation,
    serverDirectoryFor: async (runId) => path.join(storage(runId), "server"),
    processSandbox,
  });
  host.registerWorkspaceRoot({ id: "actors", alias: "@actors", environmentVariable: "RAGENTS_ACTORS_DIR", directoryFor: () => actors });
  const bash = async (input: Record<string, unknown>): Promise<string> => {
    const result = await host.execute("remote", "bash", { timeout: 30_000, ...input }) as { content: Array<{ text?: string }> };
    return result.content.map((part) => part.text ?? "").join("\n");
  };
  try {
    assert.equal(await bash({ command: "pwd" }), "on the workstation");
    assert.deepEqual(workstationCalls, ["bash"]);
    const onServer = await bash({ command: `pwd; echo "[$RAGENTS_ACTORS_DIR]"; echo written > own.txt && echo own-ok; cat ${JSON.stringify(foreignJournal)} 2>&1`, cwd: "@actors" });
    const lines = onServer.split("\n");
    assert.equal(await realpath(lines[0]!), await realpath(actors));
    assert.equal(lines[1], `[${await realpath(actors)}]`);
    assert.equal(lines[2], "own-ok");
    assert.doesNotMatch(onServer, /foreign history/);
    assert.match(onServer, /Operation not permitted|No such file or directory/);
    assert.equal(await readFile(path.join(actors, "own.txt"), "utf8"), "written\n");
    assert.deepEqual(workstationCalls, ["bash"]);
  } finally {
    await host.shutdownAll();
    await processSandbox.stop();
    await rm(data, { recursive: true, force: true });
  }
});
