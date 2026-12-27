import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { coreContracts, type HostBootstrap, type HostPackageDownload } from "../../apps/server/src/api/contracts.ts";
import { EXTENSION_API_VERSION } from "../../apps/server/src/extension-api.ts";
import { readPackageVersion } from "../../apps/server/src/host-version.ts";
import { ServerClient } from "@ragents/rpc-client/server-client";
import { hostNode, hostPackageFolder, releaseArchive, releaseHostFolder } from "../package/host-package.ts";
import { archiveName, nodeRuntime } from "../release/build-standalone.mjs";
import { hostFiles, machineTarget, serveReleases, writeRelease } from "../../apps/vscode/tests/release-fixture.ts";
import { selectWorkspaceHost, workstationHostStorage } from "./run-workspace-client.ts";

const temporary = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-cli-host-selection-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

const host = (directory: string, version: string): string => {
  const root = path.join(directory, "launching-host");
  mkdirSync(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@schlenkr/ragents", version }));
  return root;
};

test("host packages of a workstation with an own home lie in that home", () => {
  const home = path.resolve("/srv/acme/ragents");
  assert.ok(workstationHostStorage({ RAGENTS_HOME: home, LOCALAPPDATA: "C:\\local" }).startsWith(home + path.sep));
  assert.ok(!workstationHostStorage({ LOCALAPPDATA: "C:\\local" }).startsWith(home));
});

const archive = Buffer.from("the exact host package archive");
const archiveIntegrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
const download = { path: "/api/host-package", integrity: archiveIntegrity };

const server = (
  t: TestContext, version: string, hostPackage: HostPackageDownload | null = null,
  response: () => Response = () => { throw new Error("the server archive must not be requested"); },
): { transport: ServerClient; requests: string[] } => {
  const requests: string[] = [];
  const bootstrap: HostBootstrap = { version, extensionApi: EXTENSION_API_VERSION, hostPackage, product: { id: "test", title: "Test" }, plugins: [], startEntries: [] };
  const transport = new ServerClient("https://example.invalid", "workstation-session", async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const route = new URL(url).pathname;
    requests.push(route);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer workstation-session");
    if (route === "/rpc") {
      const request = JSON.parse(String(init?.body)) as { id: string; method: string };
      assert.equal(request.method, coreContracts.plugins.bootstrap.id);
      return Response.json({ jsonrpc: "2.0", id: request.id, result: bootstrap });
    }
    assert.equal(route, "/api/host-package");
    assert.equal(init?.redirect, "error");
    return response();
  });
  t.after(() => transport.rpc.close());
  return { transport, requests };
};

const installer = `
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
appendFileSync(process.env.RAGENTS_FAKE_NPM_CALLS, JSON.stringify(process.argv.slice(2)) + "\\n");
const prefix = process.argv[process.argv.indexOf("--prefix") + 1];
const integrity = "sha512-" + createHash("sha512").update(readFileSync(process.argv.at(-1))).digest("base64");
if (integrity !== process.env.RAGENTS_FAKE_ARCHIVE_INTEGRITY) throw new Error("npm received different archive bytes");
const name = process.env.RAGENTS_FAKE_HEADLESS ? "ragents-headless" : "ragents";
const root = path.join(prefix, "node_modules", "@schlenkr", name);
mkdirSync(path.join(root, "apps", "server", "src"), { recursive: true });
writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@schlenkr/" + name, version: path.basename(prefix) }));
writeFileSync(path.join(root, "apps", "server", "src", "main.ts"), "");
`;

/** An argument as if npm had installed into the final folder instead of its private staging folder. */
const unstaged = (argument: string): string => argument.replace(/[/\\]\.staging-[^/\\]+/g, "");

const fakeNpm = (directory: string): { environment: NodeJS.ProcessEnv; calls: () => string[][] } => {
  const bin = path.join(directory, "bin");
  const calls = path.join(directory, "npm-calls.jsonl");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "npm"), `#!${process.execPath}\n${installer}`, { mode: 0o755 });
  if (process.platform === "win32") {
    const cli = path.join(bin, "node_modules", "npm", "bin", "npm-cli.js");
    mkdirSync(path.dirname(cli), { recursive: true });
    writeFileSync(cli, installer);
    writeFileSync(path.join(bin, "npm.cmd"), "");
  }
  return {
    environment: { PATH: process.platform === "win32" ? `${bin}${path.delimiter}${path.dirname(process.execPath)}` : bin, RAGENTS_FAKE_NPM_CALLS: calls, RAGENTS_FAKE_ARCHIVE_INTEGRITY: archiveIntegrity },
    calls: () => existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((line) => (JSON.parse(line) as string[]).map(unstaged)) : [],
  };
};

test("the extension and the CLI name release archives exactly as the release build does", () => {
  for (const target of Object.keys(nodeRuntime.sha256)) assert.equal(releaseArchive("1.2.3", target), archiveName("1.2.3", target));
});

test("a CLI workstation reuses its launching host when the server version matches", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.40-local.abcdef");
  const { transport, requests } = server(t, "0.1.40-local.abcdef", download);
  const storage = path.join(directory, "cache");
  assert.equal(await selectWorkspaceHost(transport, root, { PATH: "" }, () => undefined, storage), root);
  assert.deepEqual(requests, ["/rpc"]);
  assert.equal(existsSync(storage), false);
});

test("a CLI workstation requires a server version before selecting a host", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.40");
  const { transport } = server(t, "");
  await assert.rejects(selectWorkspaceHost(transport, root, { PATH: "" }, () => undefined, path.join(directory, "cache")),
    /The server reports no RAgents version/);
});

test("a CLI workstation fetches each released server version from its standalone archive once, without node, npm or the server's package", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const releases = path.join(directory, "releases");
  const runtime = process.platform === "win32" ? "runtime/node.exe" : "runtime/bin/node";
  for (const version of ["0.1.40", "0.1.41"]) await writeRelease(releases, version, machineTarget, { ...hostFiles(version), [runtime]: { content: "", mode: 0o755 } });
  const served = await serveReleases(releases);
  t.after(() => served.close());
  const environment = { PATH: "", RAGENTS_RELEASES_URL: served.url };
  const first = server(t, "0.1.40", download);
  const second = server(t, "0.1.41", download);
  const firstRoot = await selectWorkspaceHost(first.transport, root, environment, () => undefined, storage);
  const secondRoot = await selectWorkspaceHost(second.transport, root, environment, () => undefined, storage);
  assert.equal(firstRoot, path.join(releaseHostFolder(storage, "0.1.40"), "app"));
  assert.equal(secondRoot, path.join(releaseHostFolder(storage, "0.1.41"), "app"));
  assert.equal(hostNode(firstRoot, { PATH: "" }), path.join(releaseHostFolder(storage, "0.1.40"), ...runtime.split("/")));
  assert.equal(await selectWorkspaceHost(first.transport, root, environment, () => undefined, storage), firstRoot);
  assert.deepEqual(served.downloads(), ["0.1.40", "0.1.41"].map((version) => `v${version}/${releaseArchive(version, machineTarget)}`));
  assert.deepEqual(first.requests, ["/rpc", "/rpc"]);
  assert.deepEqual(second.requests, ["/rpc"]);
});

test("a CLI workstation keeps a headless server package separate from a full host at the same version", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const npm = fakeNpm(directory);
  const version = "0.1.40-local.abcdef";
  const { transport } = server(t, version, { ...download, headless: true }, () => new Response(archive));
  const environment = { ...npm.environment, RAGENTS_FAKE_HEADLESS: "1" };
  const selected = await selectWorkspaceHost(transport, root, environment, () => undefined, storage);
  assert.equal(selected, path.join(hostPackageFolder(storage, version, true), "node_modules", "@schlenkr", "ragents-headless"));
  assert.deepEqual(npm.calls(), [["install", "--prefix", hostPackageFolder(storage, version, true), path.join(hostPackageFolder(storage, version, true), "host.tgz")]]);
  assert.equal(existsSync(hostPackageFolder(storage, version)), false);
});

test("a CLI workstation installs a local build from the server's authenticated verified package", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const npm = fakeNpm(directory);
  const version = "0.1.40-local.abcdef";
  const { transport, requests } = server(t, version, download, () => new Response(archive));
  const selected = await selectWorkspaceHost(transport, root, npm.environment, () => undefined, storage);
  const folder = hostPackageFolder(storage, version);
  assert.equal(readPackageVersion(selected), version);
  assert.deepEqual(requests, ["/rpc", "/api/host-package"]);
  assert.deepEqual(npm.calls(), [["install", "--prefix", folder, path.join(folder, "host.tgz")]]);
  assert.equal(existsSync(path.join(folder, "host.tgz")), false);
  assert.equal(await selectWorkspaceHost(transport, root, { PATH: "" }, () => undefined, storage), selected);
  assert.deepEqual(requests, ["/rpc", "/api/host-package", "/rpc"]);
});

test("a CLI workstation refuses a local build's package with different integrity before installing it", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const npm = fakeNpm(directory);
  const version = "0.1.40-local.abcdef";
  const { transport } = server(t, version, download, () => new Response("a modified archive"));
  await assert.rejects(selectWorkspaceHost(transport, root, npm.environment, () => undefined, storage),
    /Host 0\.1\.40-local\.abcdef is unavailable: The server's host package integrity does not match the downloaded tarball/);
  assert.equal(npm.calls().length, 0);
  assert.equal(existsSync(hostPackageFolder(storage, version)), false);
});

test("a CLI workstation names the missing server package of a local build", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const npm = fakeNpm(directory);
  const version = "0.1.40-local.abcdef";
  const { transport, requests } = server(t, version);
  await assert.rejects(selectWorkspaceHost(transport, root, npm.environment, () => undefined, storage),
    /Host 0\.1\.40-local\.abcdef is unavailable: a local build has no release archive, and the server offers no host package download/);
  assert.deepEqual(requests, ["/rpc"]);
  assert.equal(npm.calls().length, 0);
  assert.equal(existsSync(hostPackageFolder(storage, version)), false);
});

test("a CLI workstation reports denied package access and removes the failed cache", async (t) => {
  const directory = temporary(t);
  const root = host(directory, "0.1.39");
  const storage = path.join(directory, "cache");
  const npm = fakeNpm(directory);
  const version = "0.1.40-local.abcdef";
  const { transport } = server(t, version, download, () => new Response("workstation registration denied", { status: 403 }));
  await assert.rejects(selectWorkspaceHost(transport, root, npm.environment, () => undefined, storage),
    /Host 0\.1\.40-local\.abcdef is unavailable: Host package download failed: HTTP 403 workstation registration denied/);
  assert.equal(npm.calls().length, 0);
  assert.equal(existsSync(hostPackageFolder(storage, version)), false);
});
