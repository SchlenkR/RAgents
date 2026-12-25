import { spawn } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface, type Interface } from "node:readline";
import { extract as extractTar } from "tar";
import { readPackageVersion } from "../../apps/server/src/host-version.ts";
import { MissingEnvironmentError, parseMissingEnvironmentNotice, type MissingEnvironment } from "../../apps/server/src/missing-environment.ts";
import { unpackArchive } from "../../apps/server/src/plugin-support/provision.ts";
import { DomainError } from "../../packages/ragents/src/runtime/domain-error.ts";
import type { HostPackageProgress, HostPackageProgressListener } from "../../packages/ragents/src/runtime/host-progress.ts";
import type { HostPackageDownload } from "../../apps/server/src/api/contracts.ts";
import { packageManagerInvocation } from "./package-manager.ts";

const KEPT_LINES = 30;
const DRAIN_TIMEOUT_MS = 1_000;
const IDLE_TIMEOUT_MS = 60_000;
const PROGRESS_INTERVAL_MS = 250;
const MOVE_ATTEMPTS = 40;
const MOVE_RETRY_MS = 250;

/** Where the standalone archives of every release lie, as `<url>/v<version>/<file>`; RAGENTS_RELEASES_URL names a mirror with the same layout. */
const RELEASES_URL = "https://github.com/SchlenkR/RAgents/releases/download";
const RELEASE_TARGETS: readonly string[] = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-arm64", "win32-x64"];

export const isHostRoot = (candidate: string): boolean =>
  statSync(path.join(candidate, "package.json"), { throwIfNoEntry: false })?.isFile() === true
  && statSync(path.join(candidate, "apps/server/src/main.ts"), { throwIfNoEntry: false })?.isFile() === true;

export interface HostPackageSource {
  readonly download: HostPackageDownload | null | undefined;
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
}

/** A variable of the environment; on Windows in any spelling, because a copied environment keeps Path as Path. */
const variableOf = (environment: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined =>
  platform === "win32" ? Object.entries(environment).find(([key, value]) => key.toUpperCase() === name && value)?.[1] : environment[name];

export const findExecutable = (name: string, environment: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined => {
  const extensions = platform === "win32" && !path.extname(name) ? (variableOf(environment, "PATHEXT", platform) ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const directory of (variableOf(environment, "PATH", platform) ?? "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension.toLowerCase()}`);
      try {
        accessSync(candidate, constants.X_OK);
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        continue;
      }
    }
  }
  return undefined;
};

const standaloneNode = (folder: string, platform: NodeJS.Platform): string =>
  path.join(folder, "runtime", ...(platform === "win32" ? ["node.exe"] : ["bin", "node"]));

/** The Node that runs a host: a standalone host brings its own beside its app folder, a checkout or npm installation uses the one in the PATH. */
export const hostNode = (root: string, environment: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string => {
  const folder = path.dirname(root);
  if (path.basename(root) === "app" && statSync(path.join(folder, "runtime"), { throwIfNoEntry: false })?.isDirectory()) {
    const node = standaloneNode(folder, platform);
    if (!statSync(node, { throwIfNoEntry: false })?.isFile()) throw new Error(`The standalone host in ${folder} has no ${node}`);
    return node;
  }
  const node = findExecutable("node", environment, platform);
  if (!node) throw new Error(`node was not found in the PATH; the host at ${root} is a checkout or an npm installation and runs on Node 22 from the PATH`);
  return node;
};

export const drained = (readers: readonly Interface[]): Promise<unknown> => Promise.race([
  Promise.all(readers.map((reader) => new Promise<void>((settle) => reader.once("close", () => settle())))),
  new Promise<void>((settle) => setTimeout(settle, DRAIN_TIMEOUT_MS).unref()),
]);

/** A failure that carries a child process's finding about a missing environment variable. */
export const hostProcessFailure = (message: string, missing: MissingEnvironment | undefined): Error =>
  missing ? new MissingEnvironmentError(missing, message) : new Error(message);

export const runHostCommand = (file: string, args: readonly string[], cwd: string, environment: NodeJS.ProcessEnv, log: (line: string) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env: environment, stdio: ["ignore", "pipe", "pipe"] });
    let missing: MissingEnvironment | undefined;
    const recent: string[] = [];
    const line = (text: string) => {
      const notice = parseMissingEnvironmentNotice(text);
      if (notice) missing ??= notice;
      else {
        recent.push(text);
        if (recent.length > KEPT_LINES) recent.shift();
        log(text);
      }
    };
    const output = drained([child.stdout, child.stderr].map((stream) => createInterface({ input: stream }).on("line", line)));
    child.once("error", reject);
    child.once("exit", (code) => void output.then(() =>
      code === 0 ? resolve() : reject(hostProcessFailure(`${path.basename(file)} ${args.join(" ")} ended with code ${code}${recent.length ? `\n${recent.join("\n")}` : ""}`, missing))));
  });

const HOST_PACKAGE_NAME = "@schlenkr/ragents";
const packageName = (headless: boolean) => headless ? "@schlenkr/ragents-headless" : HOST_PACKAGE_NAME;

/** One folder per local build that npm installed from the server's package; fetched versions stay. */
export const hostPackageFolder = (storage: string, version: string, headless = false): string => path.join(storage, headless ? "hosts-headless" : "hosts", version);

/** One folder per released version with its unpacked standalone archive: app/ is the host, runtime/ its Node. */
export const releaseHostFolder = (storage: string, version: string): string => path.join(storage, "standalone", version);

/** The standalone archive of a release for one platform, named as scripts/release/build-standalone.mjs names it. */
export const releaseArchive = (version: string, target: string): string => `ragents-${version}-${target}.${target.startsWith("win32-") ? "zip" : "tar.gz"}`;

const installedHostRoot = (folder: string, headless: boolean): string => path.join(folder, "node_modules", ...packageName(headless).split("/"));

/** Installs the package of a local build, the server's retained tarball, with npm into its own folder and returns its root. */
export const installHostPackage = async (folder: string, tarball: string, environment: NodeJS.ProcessEnv, log: (line: string) => void, headless = false): Promise<string> => {
  const npm = findExecutable("npm", environment);
  if (!npm) {
    throw new Error("npm was not found in the PATH; the host of a local build is the server's npm package, which needs Node 22 with npm on this machine. "
      + "Released versions need neither.");
  }
  await mkdir(folder, { recursive: true });
  const args = ["install", "--prefix", folder, tarball];
  const node = process.platform === "win32" ? findExecutable("node.exe", environment) : undefined;
  if (process.platform === "win32" && !node) throw new Error("node.exe was not found in the PATH; npm needs Node 22 to install the host of a local build");
  const invocation = packageManagerInvocation("npm", args, { node, npmExecpath: environment.npm_execpath, locations: () => [npm] });
  await runHostCommand(process.platform === "win32" ? invocation.command : npm, invocation.args, folder, environment, log);
  const root = installedHostRoot(folder, headless);
  if (!isHostRoot(root)) throw new Error(`${tarball} did not leave a RAgents host in ${root}`);
  return root;
};

/** A running fetch that every caller of the same host shares, with what it reported last for callers that join later. */
interface HostFetch {
  readonly promise: Promise<string>;
  readonly listeners: Set<HostPackageProgressListener>;
  latest?: HostPackageProgress;
}

const fetchingHosts = new Map<string, HostFetch>();

const startHostFetch = (folder: string, fetchHost: (report: HostPackageProgressListener) => Promise<string>): HostFetch => {
  const listeners = new Set<HostPackageProgressListener>();
  const fetching: HostFetch = {
    listeners,
    promise: Promise.resolve().then(() => fetchHost((progress) => {
      fetching.latest = progress;
      for (const listener of listeners) listener(progress);
    })).finally(() => fetchingHosts.delete(folder)),
  };
  fetchingHosts.set(folder, fetching);
  return fetching;
};

/** The host of a version, fetched once into the storage: a released version from its standalone archive, a local build from the server's package. */
export const ensureHostPackage = async (
  storage: string, version: string, environment: NodeJS.ProcessEnv, log: (line: string) => void, source?: HostPackageSource, target?: string,
  progress?: HostPackageProgressListener,
): Promise<string> => {
  if (!/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(version)) throw new Error(`The host version ${version} is not an exact version`);
  const released = /^\d+\.\d+\.\d+$/.test(version);
  const folder = released ? releaseHostFolder(storage, version) : hostPackageFolder(storage, version, source?.download?.headless);
  const fetching = fetchingHosts.get(folder) ?? startHostFetch(folder, (report) => released
    ? fetchReleaseHost(folder, version, environment, log, target, report)
    : fetchServerHost(folder, version, environment, log, source, report));
  if (!progress) return fetching.promise;
  const listener: HostPackageProgressListener = (value) => progress(value);
  fetching.listeners.add(listener);
  if (fetching.latest) listener(fetching.latest);
  try {
    return await fetching.promise;
  } finally {
    fetching.listeners.delete(listener);
  }
};

export const verifyHostIntegrity = (content: Uint8Array, integrity: string): void => {
  if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw new Error("The server's host package integrity is not a SHA-512 integrity");
  const expected = Buffer.from(integrity.slice(7), "base64");
  const actual = createHash("sha512").update(content).digest();
  if (!timingSafeEqual(actual, expected)) throw new Error("The server's host package integrity does not match the downloaded tarball");
};

const describeFailure = (cause: unknown): string => cause instanceof Error
  ? `${cause.message}${cause.cause instanceof Error ? ` (${cause.cause.message})` : ""}`
  : String(cause);

/** The platform of the archive, this machine's unless given; the Linux archives need glibc. */
const releaseTarget = (given: string | undefined): string => {
  const target = given ?? `${process.platform}-${process.arch}`;
  if (!RELEASE_TARGETS.includes(target)) throw new Error(`no RAgents host exists for ${target}; releases cover darwin, linux and win32, each on x64 and arm64`);
  const report = !given && process.platform === "linux" ? process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined : undefined;
  if (report && !report.header?.glibcVersionRuntime) throw new Error(`no RAgents host exists for ${target} without glibc, such as Alpine; the Linux releases need glibc`);
  return target;
};

/** A mirror must use https; plain http only reaches this machine. */
const releasesUrl = (environment: NodeJS.ProcessEnv): string => {
  const configured = environment.RAGENTS_RELEASES_URL?.trim();
  if (!configured) return RELEASES_URL;
  if (!/^(?:https:\/\/[^/]|http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$))/i.test(configured)) throw new Error(`RAGENTS_RELEASES_URL ${configured} is not an https address`);
  return configured.replace(/\/+$/, "");
};

/** The size of the body as it arrives; a compressed transfer names the size before decompression, which does not fit the received bytes. */
const bodySize = (response: Response): number | undefined => {
  const length = Number(response.headers.get("content-length"));
  return Number.isSafeInteger(length) && length > 0 && !response.headers.get("content-encoding") ? length : undefined;
};

type ReceivedBytes = (downloadedBytes: number, totalBytes: number | undefined) => void;

/** Hands on every chunk and reports the received bytes at the start, at most every PROGRESS_INTERVAL_MS, and at the end. */
const receiveBody = async (response: Response, receive: (chunk: Uint8Array) => unknown, received?: ReceivedBytes): Promise<void> => {
  if (!response.body) throw new Error("The response has no body");
  const totalBytes = bodySize(response);
  const reader = response.body.getReader();
  let downloadedBytes = 0;
  let reportedAt = Date.now();
  received?.(downloadedBytes, totalBytes);
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    await receive(read.value);
    downloadedBytes += read.value.byteLength;
    if (Date.now() - reportedAt < PROGRESS_INTERVAL_MS) continue;
    reportedAt = Date.now();
    received?.(downloadedBytes, totalBytes);
  }
  received?.(downloadedBytes, totalBytes);
};

const fetchingReport = (version: string, report: HostPackageProgressListener): ReceivedBytes => (downloadedBytes, totalBytes) =>
  report({ kind: "fetching", version, downloadedBytes, ...(totalBytes === undefined ? {} : { totalBytes }) });

/** Streams a release file; a transfer that delivers nothing for a minute is aborted instead of waiting forever. */
const download = async (url: string, receive: (chunk: Uint8Array) => unknown, received?: ReceivedBytes): Promise<void> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`no data for ${IDLE_TIMEOUT_MS / 1000} seconds`)), IDLE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await receiveBody(response, (chunk) => {
      timer.refresh();
      return receive(chunk);
    }, received);
  } catch (cause) {
    throw new Error(`${url} could not be downloaded: ${describeFailure(cause)}`);
  } finally {
    clearTimeout(timer);
  }
};

const parsedManifest = (content: Buffer, url: string): { version?: unknown; files?: Record<string, unknown> } | null => {
  try {
    return JSON.parse(content.toString("utf8")) as { version?: unknown; files?: Record<string, unknown> } | null;
  } catch {
    throw new Error(`${url} is not a release manifest`);
  }
};

/** The SHA-256 that the release manifest names for the archive. */
const releaseChecksum = async (url: string, version: string, file: string): Promise<string> => {
  const chunks: Uint8Array[] = [];
  await download(url, (chunk) => chunks.push(chunk));
  const manifest = parsedManifest(Buffer.concat(chunks), url);
  if (manifest?.version !== version) throw new Error(`${url} describes version ${String(manifest?.version)}, not ${version}`);
  const checksum = manifest.files?.[file];
  if (typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) throw new Error(`${url} names no archive ${file}`);
  return checksum;
};

const downloadVerified = async (url: string, file: string, checksum: string, received: ReceivedBytes): Promise<void> => {
  const hash = createHash("sha256");
  const handle = await open(file, "wx");
  try {
    await download(url, async (chunk) => {
      hash.update(chunk);
      await handle.appendFile(chunk);
    }, received);
  } finally {
    await handle.close();
  }
  if (hash.digest("hex") !== checksum) throw new Error(`${path.basename(file)} does not match the SHA-256 of its release manifest; nothing was unpacked`);
};

/** Unpacks the archive's single top folder as the staging folder: ZIP on Windows, otherwise tar.gz with its links and modes. */
const unpackRelease = async (archive: string, file: string, staging: string): Promise<void> => {
  if (file.endsWith(".zip")) {
    await unpackArchive(await readFile(archive), `${file.slice(0, -".zip".length)}/`, path.dirname(staging), path.basename(staging));
    return;
  }
  await mkdir(staging);
  await extractTar({ file: archive, cwd: staging, strict: true, strip: 1 });
};

/** Windows can hold fresh files open for a moment, which refuses the move; a host that another client placed first is kept. */
const moveIntoPlace = async (from: string, to: string, placed: () => boolean, attempt = 1): Promise<void> => {
  try {
    await rename(from, to);
  } catch (cause) {
    if (placed()) return;
    if (attempt === MOVE_ATTEMPTS || !["EPERM", "EACCES", "EBUSY"].includes((cause as NodeJS.ErrnoException).code ?? "")) throw cause;
    await new Promise((resolve) => setTimeout(resolve, MOVE_RETRY_MS));
    await moveIntoPlace(from, to, placed, attempt + 1);
  }
};

/** Several clients on one machine share the folder: each prepares a private staging folder beside it and moves it into place. */
const placeStaged = async (folder: string, placed: () => boolean, prepare: (staging: string) => Promise<void>): Promise<void> => {
  const stagingParent = path.join(path.dirname(folder), `.staging-${process.pid}-${randomUUID()}`);
  const staging = path.join(stagingParent, path.basename(folder));
  try {
    await mkdir(stagingParent, { recursive: true });
    await prepare(staging);
    await moveIntoPlace(staging, folder, placed);
  } finally {
    await rm(stagingParent, { recursive: true, force: true, maxRetries: 5 });
  }
};

/** A released version comes from its standalone archive, verified against the release manifest before anything is unpacked. */
const fetchReleaseHost = async (folder: string, version: string, environment: NodeJS.ProcessEnv, log: (line: string) => void, given: string | undefined,
  report: HostPackageProgressListener): Promise<string> => {
  const root = path.join(folder, "app");
  if (isHostRoot(root)) return matchingHostVersion(root, version);
  try {
    const target = releaseTarget(given);
    const base = `${releasesUrl(environment)}/v${version}`;
    const file = releaseArchive(version, target);
    const checksum = await releaseChecksum(`${base}/release-manifest.json`, version, file);
    await placeStaged(folder, () => isHostRoot(root), async (staging) => {
      log(`== Downloading host ${version} from ${base}/${file}`);
      await downloadVerified(`${base}/${file}`, path.join(path.dirname(staging), file), checksum, fetchingReport(version, report));
      report({ kind: "unpacking", version });
      log(`== Unpacking ${file} into ${folder}`);
      await unpackRelease(path.join(path.dirname(staging), file), file, staging);
      const app = path.join(staging, "app");
      if (!isHostRoot(app)) throw new Error(`${file} contains no RAgents host in app/`);
      if (!statSync(standaloneNode(staging, target.split("-")[0] as NodeJS.Platform), { throwIfNoEntry: false })?.isFile()) throw new Error(`${file} contains no Node runtime`);
      const contained = readPackageVersion(app);
      if (contained !== version) throw new Error(`${file} contains RAgents ${contained}, not ${version}`);
    });
  } catch (cause) {
    throw new Error(`Host ${version} is unavailable: ${describeFailure(cause)}`);
  }
  return matchingHostVersion(root, version);
};

/** A local build has no release: its server offers the retained npm package, which only npm can install. */
const fetchServerHost = async (folder: string, version: string, environment: NodeJS.ProcessEnv, log: (line: string) => void, source: HostPackageSource | undefined,
  report: HostPackageProgressListener): Promise<string> => {
  const headless = source?.download?.headless === true;
  const installed = installedHostRoot(folder, headless);
  if (isHostRoot(installed)) return matchingHostVersion(installed, version);
  if (!source?.download) {
    throw new Error(`Host ${version} is unavailable: a local build has no release archive, ${source ? "and the server offers no host package download" : "and only a server running it can offer its host package"}`);
  }
  const { download: offered, fetch: fetchFromServer } = source;
  try {
    if (offered.path !== "/api/host-package") throw new Error("The server reports an unsupported host package download path");
    await placeStaged(folder, () => isHostRoot(installed), async (staging) => {
      log(`== Downloading host ${version}, a local build, from the server`);
      const response = await fetchFromServer(offered.path, { redirect: "error" });
      if (!response.ok) throw new Error(`Host package download failed: HTTP ${response.status} ${await response.text()}`);
      const chunks: Uint8Array[] = [];
      await receiveBody(response, (chunk) => chunks.push(chunk), fetchingReport(version, report));
      const content = Buffer.concat(chunks);
      verifyHostIntegrity(content, offered.integrity);
      await mkdir(staging, { recursive: true });
      const tarball = path.join(staging, "host.tgz");
      await writeFile(tarball, content);
      try {
        report({ kind: "installing", version });
        await installHostPackage(staging, tarball, environment, log, headless);
      } finally {
        await rm(tarball, { force: true });
      }
    });
  } catch (cause) {
    throw new Error(`Host ${version} is unavailable: ${describeFailure(cause)}`);
  }
  return matchingHostVersion(installed, version);
};

export const matchingHostVersion = (root: string, version: string): string => {
  const actual = readPackageVersion(root);
  if (actual !== version) throw new DomainError("workspace-executor-version", `The workstation host at ${root} has RAgents version ${actual}, the server requires ${version}. `
    + "A checkout must be at that version.", 409);
  return root;
};
