import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { HEADLESS_PACKAGE_NAME, PACKAGE_NAME } from "../package/build-package.ts";
import { marketplaceToken, needsNpmPublish, pendingNpmPackages, publishNpmPackages } from "./release-artifacts.ts";
import { chooseVersion, completeRelease, main, npmReleaseVersions, parseArguments } from "./publish-release.ts";

test("one release version is above every published channel, while retries keep their explicit version", () => {
  assert.equal(chooseVersion(["0.1.20", "0.1.20"], ["0.1.21", "0.1.24", "0.1.22"]), "0.1.25");
  assert.equal(chooseVersion(["0.2.0", "0.1.20"], ["0.1.24"]), "0.2.0");
  assert.equal(chooseVersion(["0.1.20"], ["0.1.25"], "0.1.25"), "0.1.25");
  assert.throws(() => chooseVersion(["1.0.0-beta"], []), /stable X.Y.Z/);
});

test("the release version covers both hosts even when the headless package is new on npm", () => {
  for (const published of [false, true]) {
    const calls: string[] = [];
    const versions = npmReleaseVersions(([command, name, field]) => {
      assert.equal(command, "view");
      assert.equal(field, "versions");
      calls.push(name!);
      if (name === HEADLESS_PACKAGE_NAME && !published) return { status: 1, stdout: "", stderr: "npm error E404" };
      return { status: 0, stdout: name === HEADLESS_PACKAGE_NAME ? '"1.2.5"' : '"1.2.3"', stderr: "" };
    });
    assert.equal(new Set(calls).size, 8);
    assert.ok(calls.includes(HEADLESS_PACKAGE_NAME) && calls.includes(PACKAGE_NAME));
    assert.equal(chooseVersion(["1.2.3"], versions), published ? "1.2.6" : "1.2.4");
  }
});

test("release options reject partial channels, malformed versions, and duplicate arguments", () => {
  assert.deepEqual(parseArguments([]), { dryRun: false });
  assert.deepEqual(parseArguments(["--dry-run", "--version", "1.2.3"]), { dryRun: true, version: "1.2.3" });
  for (const args of [["--npm-only"], ["--version"], ["--version", "01.2.3"], ["--version", "1.2.3-beta"], ["--version", "1.2.3", "--version", "1.2.4"], ["--dry-run", "--dry-run"]]) {
    assert.throws(() => parseArguments(args));
  }
});

test("a dry run lists both hosts, leaves both manifests unchanged and never dispatches a workflow", async (t) => {
  const files = [new URL("../../package.json", import.meta.url), new URL("../../apps/vscode/package.json", import.meta.url)];
  const before = files.map((file) => readFileSync(file, "utf8"));
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  await main(["--dry-run", "--version", "9.9.9"]);
  assert.ok(lines.some((line) => line.includes(`${HEADLESS_PACKAGE_NAME}, ${PACKAGE_NAME}`)));
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), before);
});

test("npm retries skip only exactly matching bytes, publish missing packages, and reject registry failures", () => {
  const artifact = { name: "@schlenkr/ragents", version: "1.2.3", filename: "package.tgz", integrity: "sha512-YWJj" };
  assert.equal(needsNpmPublish(artifact, () => ({ status: 0, stdout: '"sha512-YWJj"', stderr: "" })), false);
  assert.equal(needsNpmPublish(artifact, () => ({ status: 1, stdout: "", stderr: "npm error E404" })), true);
  assert.throws(() => needsNpmPublish(artifact, () => ({ status: 0, stdout: '"sha512-other"', stderr: "" })), /different bytes/);
  assert.throws(() => needsNpmPublish(artifact, () => ({ status: 1, stdout: "", stderr: "ECONNRESET" })), /ECONNRESET/);
  assert.throws(() => needsNpmPublish(artifact, () => ({ status: 0, stdout: "", stderr: "" })), /no integrity/);
});

test("publication orders pending tools before the headless and full hosts on fresh and resumed releases", () => {
  const tool = "@schlenkr/ragents-tools-linux-x64";
  const artifacts = [PACKAGE_NAME, HEADLESS_PACKAGE_NAME, tool].map((name) => ({
    name,
    version: "1.2.3",
    filename: "package.tgz",
    integrity: "sha512-YWJj",
  }));
  const order = [tool, HEADLESS_PACKAGE_NAME, PACKAGE_NAME];
  for (const count of [0, 1, 2, 3]) {
    const pending = pendingNpmPackages(artifacts, ([, specifier]) =>
      order.slice(0, count).some((name) => specifier === `${name}@1.2.3`)
        ? { status: 0, stdout: '"sha512-YWJj"', stderr: "" }
        : { status: 1, stdout: "", stderr: "E404" });
    assert.deepEqual(pending.map((artifact) => artifact.name), order.slice(count));
  }
});

test("the Marketplace keeps its local token", () => {
  assert.equal(marketplaceToken({ AZURE_DEVOPS_VSCE_RAGENTS_PAT: "vsce_test" }), "vsce_test");
  assert.throws(() => marketplaceToken({ VSCE_PAT: "vsce_test" }), /AZURE_DEVOPS_VSCE_RAGENTS_PAT/);
});

test("npm packages share one browser session that leaves no file behind", () => {
  const artifacts = ["first", "second"].map((name) => ({ name, version: "1.2.3", filename: `${name}.tgz`, integrity: "sha512-YWJj" }));
  for (const failing of [undefined, "login", "publish"]) {
    const calls: string[] = [];
    const sessions = new Set<string>();
    const publish = () => publishNpmPackages(artifacts, "/release", "1.2.3", ([command, file], { userconfig }) => {
      calls.push([command, file].filter(Boolean).join(" "));
      sessions.add(userconfig);
      assert.equal(existsSync(path.dirname(userconfig)), true);
      return command === failing ? 1 : 0;
    });
    if (failing) assert.throws(publish, /Rerun this release to resume version 1\.2\.3/);
    else publish();
    const expected = ["login", `publish ${path.join("/release", "first.tgz")}`, `publish ${path.join("/release", "second.tgz")}`];
    assert.deepEqual(calls, expected.slice(0, failing === "login" ? 1 : failing === "publish" ? 2 : 3));
    assert.equal(sessions.size, 1);
    assert.equal(existsSync(path.dirname([...sessions][0]!)), false);
  }
  publishNpmPackages([], "/release", "1.2.3", () => assert.fail("Nothing to publish needs no sign-in"));
});

test("a fresh release verifies access, waits for its build, then publishes locally and removes temporary files", async () => {
  const calls: string[] = [];
  const outputs: string[] = [];
  await completeRelease("1.2.3", "a".repeat(40), false, {
    preparedSource: () => undefined,
    verifyAccess: () => { calls.push("verify"); },
    build: async (version, source, directory) => {
      assert.equal(version, "1.2.3");
      assert.equal(source, "a".repeat(40));
      assert.equal(existsSync(directory), true);
      outputs.push(directory);
      calls.push("build");
    },
    publish: (directory, version, source) => {
      assert.equal(directory, outputs[0]);
      assert.equal(version, "1.2.3");
      assert.equal(source, "a".repeat(40));
      calls.push("publish");
    },
  });
  assert.deepEqual(calls, ["verify", "build", "publish"]);
  assert.equal(existsSync(outputs[0]!), false);
});

test("a build failure stops every publish, while a saved draft resumes without rebuilding or requiring a clean checkout", async () => {
  await assert.rejects(completeRelease("1.2.3", "a".repeat(40), false, {
    preparedSource: () => undefined,
    verifyAccess: () => undefined,
    build: async () => { throw new Error("native build failed"); },
    publish: () => assert.fail("A failed build must not publish"),
  }), /native build failed/);
  const calls: string[] = [];
  await completeRelease("1.2.3", "b".repeat(40), true, {
    preparedSource: () => "a".repeat(40),
    verifyAccess: () => assert.fail("The publisher verifies access when resuming"),
    build: async () => assert.fail("A saved draft must not dispatch a workflow"),
    publish: (directory, version, source) => {
      assert.equal(directory, undefined);
      assert.equal(version, "1.2.3");
      assert.equal(source, "a".repeat(40));
      calls.push("publish");
    },
  });
  assert.deepEqual(calls, ["publish"]);
});
