import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { HOST_API_RECORD_FILE, readPackageVersion } from "../../server/src/host-version";
import { missingEnvironmentNotice, missingEnvironmentOf } from "../../server/src/missing-environment";
import { bundledBash, bundledRipgrep, ensureHostPackage, findExecutable, hostNode, hostPackageFolder, inheritedEnvironment, installHostPackage, packagedHostVersion, releaseHostFolder, startHost } from "../src/host-process";
import type { HostPackageSource } from "../../../scripts/package/host-package.ts";
import { hostProgressShare, hostProgressText, type HostPackageProgress } from "../../../packages/ragents/src/runtime/host-progress.ts";
import { packageManagerInvocation } from "../../../scripts/package/package-manager.ts";
import { hostFiles, serveReleases, writeRelease, type ReleaseFile, type ServedReleaseOptions, type ServedReleases } from "./release-fixture";

test("Windows installs the server tarball of a local build with spaces as literal Node arguments", () => {
  const npm = "C:\\Program Files\\nodejs\\npm.cmd";
  const cli = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const folder = "C:\\Users\\Demo User\\AppData\\Local\\ragents\\hosts\\0.1.40-local.abc";
  const args = ["install", "--prefix", folder, `${folder}\\host.tgz`];
  assert.deepEqual(packageManagerInvocation("npm", args, { platform: "win32", node, npmExecpath: "", locations: () => [npm], exists: (file) => file === cli }),
    { command: node, args: [cli, ...args] });
});

const checkoutRoot = path.resolve(import.meta.dirname, "../../..");

const fakeHost = (body: string): { file: string; args: string[]; cwd: string } => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-fake-host-"));
  const script = path.join(directory, "host.mjs");
  writeFileSync(script, body);
  return { file: process.execPath, args: [script], cwd: directory };
};

const announcing = `
process.stderr.write("Configuration loaded\\n");
console.log("Profile " + process.env.PRODUCT_PROFILE + " from " + process.env.PRODUCT_PROFILE_FILE + " with data " + process.env.DATA_DIR);
process.on("SIGTERM", () => { console.log("ended"); process.exit(0); });
console.log(JSON.stringify({ ragents: { url: "http://127.0.0.1:43210", token: "t0ken", pid: process.pid } }));
setInterval(() => {}, 1000);
`;

/** stderr and stdout are separate pipes; a stderr line may arrive after the announcement on stdout. */
const logged = async (lines: readonly string[], line: string): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!lines.includes(line)) {
    if (Date.now() > deadline) throw new Error(`The host did not log "${line}": ${lines.join(" | ")}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("the host is started with profile and data folder, the announcement is read, and the process is ended on disconnect", async (t) => {
  const lines: string[] = [];
  const host = await startHost({
    profile: "test", profileFile: "/x/ragents.config.test.ts", dataDirectory: "/tmp/data", environment: { ...process.env },
    log: (line) => lines.push(line), hostPath: checkoutRoot, command: fakeHost(announcing), bash: undefined, rg: undefined,
  });
  t.after(() => host.stop());
  assert.equal(host.url, "http://127.0.0.1:43210");
  assert.equal(host.token, "t0ken");
  await logged(lines, "Configuration loaded");
  assert.ok(lines.includes("Profile test from /x/ragents.config.test.ts with data /tmp/data"));
  await host.stop();
  assert.equal(await host.exited, 0);
  await host.stop();
});

const announcingParent = `
console.log("Parent process " + process.env.RAGENTS_PARENT_PID);
console.log("Bash " + process.env.RAGENTS__WORKSPACE__RAGENTS_BASH);
console.log("rg " + process.env.RAGENTS__WORKSPACE__RAGENTS_RG);
process.on("SIGTERM", () => process.exit(0));
console.log(JSON.stringify({ ragents: { url: "http://127.0.0.1:43211", token: null, pid: process.pid } }));
setInterval(() => {}, 1000);
`;

test("the host knows the process id of the extension and therefore does not outlive it", async (t) => {
  const lines: string[] = [];
  const host = await startHost({
    profile: "test", profileFile: "/x/ragents.config.test.ts", dataDirectory: "/tmp/data", environment: { ...process.env },
    log: (line) => lines.push(line), hostPath: checkoutRoot, command: fakeHost(announcingParent), bash: "C:/tools/ragents/usr/bin/bash.exe",
    rg: "C:/tools/ragents/rg/rg.exe",
  });
  t.after(() => host.stop());
  assert.ok(lines.includes(`Parent process ${process.pid}`), lines.join("\n"));
  assert.ok(lines.includes("Bash C:/tools/ragents/usr/bin/bash.exe"), lines.join("\n"));
  assert.ok(lines.includes("rg C:/tools/ragents/rg/rg.exe"), lines.join("\n"));
  await host.stop();
  assert.equal(await host.exited, 0);
});

const hostFolderWith = (t: TestContext, record: string | undefined): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-host-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, HOST_API_RECORD_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  if (record !== undefined) writeFileSync(file, record);
  return directory;
};

const reportingSettings = `
const names = ["PROCESS_SANDBOX", "RAGENTS_BASH", "RAGENTS_RG"].flatMap((key) => [key, "RAGENTS__WORKSPACE__" + key]);
console.log("Settings " + JSON.stringify(Object.fromEntries(names.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]))));
process.on("SIGTERM", () => process.exit(0));
console.log(JSON.stringify({ ragents: { url: "http://127.0.0.1:43212", token: null, pid: process.pid } }));
setInterval(() => {}, 1000);
`;

const receivedSettings = async (hostPath: string, given: NodeJS.ProcessEnv, tools: { bash?: string; rg?: string } = {}): Promise<unknown> => {
  const lines: string[] = [];
  const host = await startHost({
    profile: "test", profileFile: "/x", dataDirectory: "/tmp", environment: { PATH: process.env.PATH, ...given }, log: (line) => lines.push(line),
    hostPath, command: fakeHost(reportingSettings), bash: tools.bash, rg: tools.rg,
  });
  await host.stop();
  return JSON.parse(lines.find((line) => line.startsWith("Settings "))!.slice("Settings ".length));
};

test("an older host gets the workspace settings under their bare names, a newer one under their path", async (t) => {
  const older = hostFolderWith(t, '{"version":25}');
  const newer = hostFolderWith(t, '{"version":26}');
  const tools = { bash: "/ext/bash", rg: "/ext/rg" };
  assert.deepEqual(await receivedSettings(older, {}, tools), { PROCESS_SANDBOX: "off", RAGENTS_BASH: "/ext/bash", RAGENTS_RG: "/ext/rg" });
  assert.deepEqual(await receivedSettings(newer, {}, tools),
    { RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off", RAGENTS__WORKSPACE__RAGENTS_BASH: "/ext/bash", RAGENTS__WORKSPACE__RAGENTS_RG: "/ext/rg" });
  assert.deepEqual(await receivedSettings(hostFolderWith(t, '{"version":27}'), {}), { RAGENTS__WORKSPACE__PROCESS_SANDBOX: "off" });
});

test("a value of the user reaches either host under the name it reads, whichever name the user set", async (t) => {
  const older = hostFolderWith(t, '{"version":25}');
  const newer = hostFolderWith(t, '{"version":26}');
  for (const given of [
    { PROCESS_SANDBOX: "on", RAGENTS_BASH: "/home/user/bash", RAGENTS_RG: "/home/user/rg" },
    { RAGENTS__WORKSPACE__PROCESS_SANDBOX: "on", RAGENTS__WORKSPACE__RAGENTS_BASH: "/home/user/bash", RAGENTS__WORKSPACE__RAGENTS_RG: "/home/user/rg" },
  ]) {
    assert.deepEqual(await receivedSettings(older, given), { PROCESS_SANDBOX: "on", RAGENTS_BASH: "/home/user/bash", RAGENTS_RG: "/home/user/rg" });
    assert.deepEqual(await receivedSettings(newer, given),
      { RAGENTS__WORKSPACE__PROCESS_SANDBOX: "on", RAGENTS__WORKSPACE__RAGENTS_BASH: "/home/user/bash", RAGENTS__WORKSPACE__RAGENTS_RG: "/home/user/rg" });
  }
  assert.deepEqual(await receivedSettings(older, { PROCESS_SANDBOX: "auto", RAGENTS__WORKSPACE__PROCESS_SANDBOX: "on" }), { PROCESS_SANDBOX: "on" });
});

test("a host whose version cannot be determined is not started", async (t) => {
  for (const [record, reason] of [[undefined, /host-api\.json is missing/], ['{"version":"new"}', /version is not a host API number/], ["{", /JSON/]] as const) {
    const hostPath = hostFolderWith(t, record);
    const refusal = await receivedSettings(hostPath, {}).then(() => undefined, (error: Error) => error.message);
    assert.ok(refusal);
    assert.ok(refusal.startsWith(`The host in ${hostPath} was not started because its version cannot be determined: `), refusal);
    assert.match(refusal, reason);
  }
});

test("a host that ends before the announcement or stays silent is a named error with its last lines", async () => {
  await assert.rejects(startHost({
    profile: "test", profileFile: "/x", dataDirectory: "/tmp", environment: { ...process.env }, log: () => undefined,
    hostPath: checkoutRoot, command: fakeHost(`console.error("RAgents does not start: port in use"); process.exit(1);`), bash: undefined, rg: undefined,
  }), /ended before its announcement with code 1[\s\S]*port in use/);
  await assert.rejects(startHost({
    profile: "test", profileFile: "/x", dataDirectory: "/tmp", environment: { ...process.env }, log: () => undefined,
    hostPath: checkoutRoot, command: fakeHost(`setInterval(() => {}, 1000);`), startTimeoutMs: 300, bash: undefined, rg: undefined,
  }), /did not announce itself/);
  await assert.rejects(startHost({
    profile: "test", profileFile: "/x", dataDirectory: "/tmp", environment: { ...process.env }, log: () => undefined,
    hostPath: checkoutRoot, command: { file: "/nowhere/node", args: [], cwd: tmpdir() }, bash: undefined, rg: undefined,
  }), /could not be started/);
});

test("if the host fails on an environment variable, its error carries its name, not just the sentence", async () => {
  const lines: string[] = [];
  const missing = { variable: "SERVICE_TOKEN", section: "ragents.example", key: "SERVICE_KEY" };
  const sentence = `RAgents does not start: ragents.config.test.ts: ${missing.section}.${missing.key} refers with env("${missing.variable}") to an unset environment variable.`;
  const command = fakeHost(`
console.error(${JSON.stringify(sentence)});
console.error(${JSON.stringify(missingEnvironmentNotice(missing))});
process.exit(1);
`);
  const cause = await startHost({
    profile: "test", profileFile: "/x", dataDirectory: "/tmp", environment: { ...process.env }, log: (line) => lines.push(line), hostPath: checkoutRoot, command, bash: undefined, rg: undefined,
  }).then(() => undefined, (error: unknown) => error);
  assert.deepEqual(missingEnvironmentOf(cause), missing, `not a named error: ${String(cause)}`);
  assert.match((cause as Error).message, /ended before its announcement with code 1[\s\S]*SERVICE_TOKEN/);
  assert.ok(!lines.some((line) => line.startsWith("ragents:missing-environment")), "the log line does not appear in the output channel");
});

test("the Windows build brings its bash under dist/bash/<platform>, other platforms use the system one", () => {
  assert.equal(bundledBash("/ext", "win32", "x64"), path.join("/ext", "dist", "bash", "win32-x64", "usr", "bin", "bash.exe"));
  assert.equal(bundledBash("/ext", "win32", "arm64"), path.join("/ext", "dist", "bash", "win32-arm64", "usr", "bin", "bash.exe"));
  assert.equal(bundledBash("/ext", "darwin", "arm64"), undefined);
  assert.equal(bundledBash("/ext", "linux", "x64"), undefined);
});

test("the build of a platform brings its rg under dist/rg/<platform>, the universal one none", () => {
  const extension = mkdtempSync(path.join(tmpdir(), "ragents-extension-"));
  for (const [target, file] of [["darwin-arm64", "rg"], ["win32-x64", "rg.exe"]] as const) {
    mkdirSync(path.join(extension, "dist", "rg", target), { recursive: true });
    writeFileSync(path.join(extension, "dist", "rg", target, file), "");
  }
  assert.equal(bundledRipgrep(extension, "darwin", "arm64"), path.join(extension, "dist", "rg", "darwin-arm64", "rg"));
  assert.equal(bundledRipgrep(extension, "win32", "x64"), path.join(extension, "dist", "rg", "win32-x64", "rg.exe"));
  assert.equal(bundledRipgrep(extension, "linux", "x64"), undefined, "the universal build carries no rg");
  assert.equal(bundledRipgrep(extension, "win32", "arm64"), undefined);
});

test("the inherited environment omits only the variables of the surrounding VS Code", () => {
  const saved = { ...process.env };
  process.env.VSCODE_PID = "1";
  process.env.ELECTRON_RUN_AS_NODE = "1";
  process.env.BASH_ENV = "/home/user/.bashrc";
  try {
    const environment = inheritedEnvironment();
    assert.equal(environment.VSCODE_PID, undefined);
    assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(environment.BASH_ENV, "/home/user/.bashrc");
    assert.equal(environment.PATH, process.env.PATH);
  } finally {
    for (const name of ["VSCODE_PID", "ELECTRON_RUN_AS_NODE", "BASH_ENV"]) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

test("findExecutable searches the PATH", () => {
  assert.equal(findExecutable("node", { PATH: path.dirname(process.execPath) }), process.execPath);
  assert.equal(findExecutable("does-not-exist", { PATH: path.dirname(process.execPath) }), undefined);
});

test("findExecutable reads the Windows spelling Path of a copied environment", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-path-spelling-"));
  const npm = path.join(directory, "npm.cmd");
  writeFileSync(npm, "", { mode: 0o755 });
  assert.equal(findExecutable("npm", { Path: directory, PATHEXT: ".EXE;.CMD" }, "win32"), npm);
  assert.equal(findExecutable("npm", { Path: directory, PATHEXT: ".EXE;.CMD" }, "linux"), undefined);
});

test("a local profile fetches the version that is in the package.json of the extension", () => {
  assert.equal(packagedHostVersion(path.resolve(import.meta.dirname, "..")), readPackageVersion(path.resolve(import.meta.dirname, "../../..")),
    "extension and host package belong together");
  const empty = mkdtempSync(path.join(tmpdir(), "ragents-manifest-"));
  writeFileSync(path.join(empty, "package.json"), JSON.stringify({ name: "ragents-vscode" }));
  assert.throws(() => packagedHostVersion(empty), /ragents\.packageVersion names the version of @schlenkr\/ragents/);
});

/** A served release folder and a fresh extension storage on a machine whose PATH has neither node nor npm. */
const releaseMachine = async (t: TestContext, gate?: string, options: ServedReleaseOptions = {}): Promise<{ releases: string; storage: string; served: ServedReleases; environment: NodeJS.ProcessEnv }> => {
  const releases = mkdtempSync(path.join(tmpdir(), "ragents-releases-"));
  const storage = mkdtempSync(path.join(tmpdir(), "ragents-storage-"));
  const served = await serveReleases(releases, gate, options);
  t.after(async () => {
    await served.close();
    rmSync(releases, { recursive: true, force: true });
    rmSync(storage, { recursive: true, force: true });
  });
  return { releases, storage, served, environment: { PATH: "", RAGENTS_RELEASES_URL: served.url } };
};

const unixHost = (version: string): Readonly<Record<string, ReleaseFile>> => ({ ...hostFiles(version), "runtime/bin/node": { content: "", mode: 0o755 } });

const archive = Buffer.from("the exact host package archive");
const archiveIntegrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
const download = { path: "/api/host-package", integrity: archiveIntegrity };

test("a released host comes once from its verified standalone archive, needs neither node nor npm, and runs on the Node it brings", async (t) => {
  const machine = await releaseMachine(t);
  await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.1.0"));
  const fetch = t.mock.fn(async () => { throw new Error("a released host is never requested from the server"); });
  const lines: string[] = [];
  const roots = await Promise.all([1, 2].map(() =>
    ensureHostPackage(machine.storage, "0.1.0", machine.environment, (line) => lines.push(line), { download, fetch }, "linux-x64")));
  const folder = releaseHostFolder(machine.storage, "0.1.0");
  assert.deepEqual(roots, [path.join(folder, "app"), path.join(folder, "app")]);
  assert.deepEqual(machine.served.downloads(), ["v0.1.0/ragents-0.1.0-linux-x64.tar.gz"], "concurrent requests share one download");
  assert.ok(lines.includes(`== Downloading host 0.1.0 from ${machine.served.url}/v0.1.0/ragents-0.1.0-linux-x64.tar.gz`), lines.join("\n"));
  assert.equal(hostNode(path.join(folder, "app"), {}, "linux"), path.join(folder, "runtime", "bin", "node"));
  assert.equal(await ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, { download, fetch }, "linux-x64"), path.join(folder, "app"));
  assert.equal(machine.served.downloads().length, 1, "a fetched version stays");
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(readdirSync(path.dirname(folder)), ["0.1.0"], "no staging folder remains");
});

type Fetching = Extract<HostPackageProgress, { kind: "fetching" }>;
const fetchingOf = (progress: readonly HostPackageProgress[]): Fetching[] => progress.filter((entry): entry is Fetching => entry.kind === "fetching");

test("callers that share a download each get its progress, a few updates per second, also when they join in the middle", async (t) => {
  const machine = await releaseMachine(t, undefined, { chunkSize: 4096, chunkDelayMs: 20 });
  const archive = await writeRelease(machine.releases, "0.1.0", "linux-x64", {
    ...unixHost("0.1.0"), "app/assets/demo.txt": { content: randomBytes(128 * 1024).toString("base64") },
  });
  const size = readFileSync(archive).length;
  const ensure = (progress?: (entry: HostPackageProgress) => void) =>
    ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64", progress);
  const first: HostPackageProgress[] = [];
  const late: HostPackageProgress[] = [];
  const halfway = Promise.withResolvers<void>();
  const started = Date.now();
  const firstCall = ensure((entry) => {
    first.push(entry);
    if (entry.kind === "fetching" && entry.downloadedBytes > 0) halfway.resolve();
  });
  await halfway.promise;
  const lateCall = ensure((entry) => late.push(entry));
  assert.deepEqual(late, [first.at(-1)], "a caller that joins starts with the current state");
  const roots = await Promise.all([firstCall, lateCall, ensure()]);
  const updates = fetchingOf(first);
  assert.equal(new Set(roots).size, 1);
  assert.equal(machine.served.downloads().length, 1, "all callers share one transfer");
  assert.deepEqual(updates[0], { kind: "fetching", version: "0.1.0", downloadedBytes: 0, totalBytes: size });
  assert.ok(updates.every((entry, index) => index === 0 || entry.downloadedBytes >= updates[index - 1]!.downloadedBytes));
  assert.ok(updates.length >= 3 && updates.length <= 3 + (Date.now() - started) / 250, `${updates.length} updates`);
  for (const progress of [first, late]) {
    assert.equal(fetchingOf(progress).at(-1)?.downloadedBytes, size);
    assert.deepEqual(progress.at(-1), { kind: "unpacking", version: "0.1.0" });
  }
});

for (const [reason, options] of [["without Content-Length", { omitContentLength: true }], ["with a compressed transfer", { gzip: true }]] as const) {
  test(`a download ${reason} names no total`, async (t) => {
    const machine = await releaseMachine(t, undefined, options);
    const archive = await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.1.0"));
    const progress: HostPackageProgress[] = [];
    await ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64", (entry) => progress.push(entry));
    const updates = fetchingOf(progress);
    assert.ok(updates.length >= 2);
    assert.ok(updates.every((entry) => !("totalBytes" in entry)));
    assert.equal(updates.at(-1)?.downloadedBytes, readFileSync(archive).length);
  });
}

test("the progress text names real megabytes and its share only with a known total", () => {
  const fetching = (downloaded: number, total?: number): HostPackageProgress => ({
    kind: "fetching", version: "0.1.0", downloadedBytes: downloaded * 1024 * 1024, ...(total === undefined ? {} : { totalBytes: total * 1024 * 1024 }),
  });
  assert.equal(hostProgressText(fetching(46.3, 118)), "Fetching host 0.1.0, 46 of 118 MB");
  assert.equal(hostProgressText(fetching(1.24, 5.9)), "Fetching host 0.1.0, 1.2 of 5.9 MB");
  assert.equal(hostProgressText(fetching(46.3)), "Fetching host 0.1.0, 46 MB");
  assert.equal(hostProgressShare(fetching(59, 118)), 50);
  assert.equal(hostProgressShare(fetching(59)), undefined);
  assert.equal(hostProgressShare({ kind: "unpacking", version: "0.1.0" }), undefined);
});

test("the Windows archive that PowerShell writes with backslashes unpacks into app and a runtime with node.exe", async (t) => {
  const machine = await releaseMachine(t);
  await writeRelease(machine.releases, "0.1.0", "win32-x64", { ...hostFiles("0.1.0"), "runtime/node.exe": { content: "MZ" } });
  const root = await ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "win32-x64");
  const folder = releaseHostFolder(machine.storage, "0.1.0");
  assert.equal(root, path.join(folder, "app"));
  assert.deepEqual(readdirSync(folder).sort(), ["app", "runtime"]);
  assert.equal(hostNode(root, { Path: "C:\\Program Files\\nodejs" }, "win32"), path.join(folder, "runtime", "node.exe"));
});

test("a host is started with the Node of its standalone folder, a checkout with node from the PATH", () => {
  const standalone = mkdtempSync(path.join(tmpdir(), "ragents-standalone-"));
  mkdirSync(path.join(standalone, "app"));
  mkdirSync(path.join(standalone, "runtime"));
  assert.throws(() => hostNode(path.join(standalone, "app"), { PATH: path.dirname(process.execPath) }, "linux"),
    new RegExp(`The standalone host in .* has no .*runtime.bin.node`));
  const checkout = mkdtempSync(path.join(tmpdir(), "ragents-checkout-"));
  assert.equal(hostNode(checkout, { PATH: path.dirname(process.execPath) }), process.execPath);
  assert.throws(() => hostNode(checkout, { PATH: "" }), /node was not found in the PATH; the host at .* is a checkout or an npm installation/);
});

test("a tampered archive is refused before anything is unpacked, and the next request fetches the repaired release", async (t) => {
  const machine = await releaseMachine(t);
  const file = await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.1.0"));
  const genuine = readFileSync(file);
  writeFileSync(file, Buffer.concat([genuine, Buffer.from("tampered")]));
  await assert.rejects(ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64"),
    /Host 0\.1\.0 is unavailable: ragents-0\.1\.0-linux-x64\.tar\.gz does not match the SHA-256 of its release manifest; nothing was unpacked/);
  assert.deepEqual(readdirSync(path.join(machine.storage, "standalone")), [], "neither the host nor a staging folder remains");
  writeFileSync(file, genuine);
  assert.equal(await ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64"),
    path.join(releaseHostFolder(machine.storage, "0.1.0"), "app"));
});

test("a missing release, an unreachable mirror and a platform without release are named causes", async (t) => {
  const machine = await releaseMachine(t);
  await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.1.0"));
  const fetchHost = (version: string, environment: NodeJS.ProcessEnv, target: string) =>
    ensureHostPackage(machine.storage, version, environment, () => undefined, undefined, target);
  await assert.rejects(fetchHost("0.9.0", machine.environment, "linux-x64"),
    /Host 0\.9\.0 is unavailable: http:\/\/127\.0\.0\.1:\d+\/v0\.9\.0\/release-manifest\.json could not be downloaded: HTTP 404/);
  await assert.rejects(fetchHost("0.1.0", machine.environment, "darwin-arm64"),
    /Host 0\.1\.0 is unavailable: http:\/\/127\.0\.0\.1:\d+\/v0\.1\.0\/release-manifest\.json names no archive ragents-0\.1\.0-darwin-arm64\.tar\.gz/);
  await assert.rejects(fetchHost("0.1.0", machine.environment, "freebsd-x64"),
    /Host 0\.1\.0 is unavailable: no RAgents host exists for freebsd-x64; releases cover darwin, linux and win32, each on x64 and arm64/);
  const closed = await serveReleases(machine.releases);
  await closed.close();
  await assert.rejects(fetchHost("0.1.0", { RAGENTS_RELEASES_URL: closed.url }, "linux-x64"), /release-manifest\.json could not be downloaded: fetch failed \(connect ECONNREFUSED/);
  await assert.rejects(fetchHost("0.1.0", { RAGENTS_RELEASES_URL: "http://mirror.example/releases" }, "linux-x64"),
    /RAGENTS_RELEASES_URL http:\/\/mirror\.example\/releases is not an https address/);
  await assert.rejects(fetchHost("../other", machine.environment, "linux-x64"), /The host version \.\.\/other is not an exact version/);
  assert.deepEqual(machine.served.downloads(), [], "no archive was requested");
  assert.deepEqual(readdirSync(machine.storage), []);
});

test("a host of another version is refused, whether in the archive or in the cache", async (t) => {
  const machine = await releaseMachine(t);
  await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.0.1"));
  await writeRelease(machine.releases, "0.2.0", "linux-x64", hostFiles("0.2.0"));
  await assert.rejects(ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64"),
    /Host 0\.1\.0 is unavailable: ragents-0\.1\.0-linux-x64\.tar\.gz contains RAgents 0\.0\.1, not 0\.1\.0/);
  await assert.rejects(ensureHostPackage(machine.storage, "0.2.0", machine.environment, () => undefined, undefined, "linux-x64"),
    /Host 0\.2\.0 is unavailable: ragents-0\.2\.0-linux-x64\.tar\.gz contains no Node runtime/);
  assert.deepEqual(readdirSync(path.join(machine.storage, "standalone")), []);
  const cached = path.join(releaseHostFolder(machine.storage, "0.3.0"), "app");
  mkdirSync(path.join(cached, "apps", "server", "src"), { recursive: true });
  writeFileSync(path.join(cached, "package.json"), JSON.stringify({ name: "@schlenkr/ragents", version: "0.0.3" }));
  writeFileSync(path.join(cached, "apps", "server", "src", "main.ts"), "");
  await assert.rejects(ensureHostPackage(machine.storage, "0.3.0", machine.environment, () => undefined, undefined, "linux-x64"),
    /has RAgents version 0\.0\.3, the server requires 0\.3\.0/);
  assert.equal(machine.served.downloads().length, 2);
});

test("clients in other processes unpack into private folders and keep the host that arrives first", async (t) => {
  const gate = path.join(mkdtempSync(path.join(tmpdir(), "ragents-gate-")), "open");
  const machine = await releaseMachine(t, gate);
  await writeRelease(machine.releases, "0.1.0", "linux-x64", unixHost("0.1.0"));
  const fetching = ensureHostPackage(machine.storage, "0.1.0", machine.environment, () => undefined, undefined, "linux-x64");
  const standalone = path.join(machine.storage, "standalone");
  while (!existsSync(standalone) || !readdirSync(standalone).some((name) => name.startsWith(".staging-"))) await new Promise((resolve) => setTimeout(resolve, 10));
  const other = path.join(releaseHostFolder(machine.storage, "0.1.0"), "app");
  mkdirSync(path.join(other, "apps", "server", "src"), { recursive: true });
  writeFileSync(path.join(other, "package.json"), JSON.stringify({ name: "@schlenkr/ragents", version: "0.1.0" }));
  writeFileSync(path.join(other, "apps", "server", "src", "main.ts"), "");
  writeFileSync(path.join(other, "first"), "");
  writeFileSync(gate, "");
  assert.equal(await fetching, other);
  assert.ok(existsSync(path.join(other, "first")), "the host that arrived first stays in place");
  assert.deepEqual(readdirSync(standalone), ["0.1.0"]);
});

/** An npm that records the calls, checks that it received the server's archive, and leaves the host behind the way a real installation would. */
const fakeNpm = (body: string): { directory: string; environment: NodeJS.ProcessEnv; calls: () => string[] } => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-fake-npm-"));
  const calls = path.join(directory, "calls.txt");
  writeFileSync(path.join(directory, "npm"), `#!${process.execPath}\n${body}`, { mode: 0o755 });
  if (process.platform === "win32") {
    const cli = path.join(directory, "node_modules", "npm", "bin", "npm-cli.js");
    mkdirSync(path.dirname(cli), { recursive: true });
    writeFileSync(cli, body);
    writeFileSync(path.join(directory, "npm.cmd"), "");
  }
  return {
    directory,
    environment: {
      PATH: process.platform === "win32" ? `${directory}${path.delimiter}${path.dirname(process.execPath)}` : directory,
      RAGENTS_FAKE_NPM_CALLS: calls,
      RAGENTS_FAKE_ARCHIVE_INTEGRITY: archiveIntegrity,
    },
    calls: () => existsSync(calls) ? readFileSync(calls, "utf8").split("\n").filter(Boolean) : [],
  };
};

/** The calls as if npm had installed into the final folder instead of its private staging folder. */
const unstaged = (calls: string[]): string[] => calls.map((call) => call.replace(/[/\\]\.staging-[^/\\]+/g, ""));

const installing = `
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
appendFileSync(process.env.RAGENTS_FAKE_NPM_CALLS, process.argv.slice(2).join(" ") + "\\n");
const integrity = "sha512-" + createHash("sha512").update(readFileSync(process.argv.at(-1))).digest("base64");
if (integrity !== process.env.RAGENTS_FAKE_ARCHIVE_INTEGRITY) throw new Error("npm received different archive bytes");
const prefix = process.argv[process.argv.indexOf("--prefix") + 1];
const root = path.join(prefix, "node_modules", "@schlenkr", "ragents");
mkdirSync(path.join(root, "apps", "server", "src"), { recursive: true });
writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@schlenkr/ragents", version: path.basename(prefix) }));
writeFileSync(path.join(root, "apps", "server", "src", "main.ts"), "");
console.log("added 1 package");
`;

test("a local build has no release: its host is the verified server package, installed once with npm and reused without it", async (t) => {
  const npm = fakeNpm(installing);
  const storage = mkdtempSync(path.join(tmpdir(), "ragents-storage-"));
  t.after(() => { rmSync(npm.directory, { recursive: true, force: true }); rmSync(storage, { recursive: true, force: true }); });
  const version = "0.1.40-local.abcdef";
  const folder = hostPackageFolder(storage, version);
  const fetch = t.mock.fn(async (_path: string, _init?: RequestInit) => new Response(archive, { headers: { "content-length": String(archive.length) } }));
  const lines: string[] = [];
  const progress: HostPackageProgress[] = [];
  const root = await ensureHostPackage(storage, version, npm.environment, (line) => lines.push(line), { download, fetch }, undefined, (entry) => progress.push(entry));
  assert.equal(readPackageVersion(root), version);
  assert.deepEqual(unstaged(npm.calls()), [`install --prefix ${folder} ${path.join(folder, "host.tgz")}`]);
  assert.deepEqual(fetch.mock.calls[0]?.arguments, ["/api/host-package", { redirect: "error" }]);
  assert.ok(lines.includes("added 1 package"), "the npm output appears in the channel");
  assert.equal(fetchingOf(progress).at(-1)?.totalBytes, archive.length);
  assert.deepEqual(progress.at(-1), { kind: "installing", version });
  assert.equal(existsSync(path.join(folder, "host.tgz")), false);
  assert.equal(await ensureHostPackage(storage, version, { PATH: "" }, () => undefined, { download, fetch }), root);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(npm.calls().length, 1);
});

test("a local build without a usable server package or without npm is a named error and leaves no version cache", async (t) => {
  const npm = fakeNpm(installing);
  const storage = mkdtempSync(path.join(tmpdir(), "ragents-storage-"));
  t.after(() => { rmSync(npm.directory, { recursive: true, force: true }); rmSync(storage, { recursive: true, force: true }); });
  const version = "0.1.40-local.abcdef";
  const fetchHost = (environment: NodeJS.ProcessEnv, source: HostPackageSource) => ensureHostPackage(storage, version, environment, () => undefined, source);
  await assert.rejects(fetchHost(npm.environment, { download, fetch: async () => new Response("a modified archive") }),
    /Host 0\.1\.40-local\.abcdef is unavailable: The server's host package integrity does not match the downloaded tarball/);
  await assert.rejects(fetchHost(npm.environment, { download: null, fetch: async () => { throw new Error("no download was advertised"); } }),
    /Host 0\.1\.40-local\.abcdef is unavailable: a local build has no release archive, and the server offers no host package download/);
  await assert.rejects(ensureHostPackage(storage, version, npm.environment, () => undefined),
    /Host 0\.1\.40-local\.abcdef is unavailable: a local build has no release archive, and only a server running it can offer its host package/);
  await assert.rejects(fetchHost(npm.environment, { download, fetch: async () => new Response("workstation registration denied", { status: 403 }) }),
    /Host package download failed: HTTP 403 workstation registration denied/);
  await assert.rejects(fetchHost({ PATH: "" }, { download, fetch: async () => new Response(archive) }),
    /npm was not found in the PATH; the host of a local build is the server's npm package, which needs Node 22 with npm on this machine/);
  assert.equal(npm.calls().length, 0);
  assert.equal(existsSync(hostPackageFolder(storage, version)), false);
  const empty = fakeNpm(`
require("node:fs").appendFileSync(process.env.RAGENTS_FAKE_NPM_CALLS, "empty\\n");
`);
  await assert.rejects(() => installHostPackage(path.join(storage, "empty"), "anything.tgz", empty.environment, () => undefined), /anything\.tgz did not leave a RAgents host/);
});
