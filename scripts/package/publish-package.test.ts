import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { nextVersion, readVersion, releaseVersion, versionLine, writeHostPackageVersion, writeVersion } from "../publish-version.ts";
import { HEADLESS_PACKAGE_NAME, PACKAGE_NAME } from "./build-package.ts";
import { latestPublishedVersion, oneLine, publishedVersions, publishPlan, type NpmResult, type NpmRunner } from "./publish-package.ts";

const manifest = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: PACKAGE_NAME,
  version: "0.1.0",
  publishConfig: { access: "public" },
  ragents: { hostVersion: "a".repeat(40), headless: false },
  ...over,
});

const fakeNpm = (answers: Record<string, NpmResult>) => {
  const calls: { args: readonly string[]; cwd: string }[] = [];
  const npm: NpmRunner = (args, options) => {
    calls.push({ args, cwd: options.cwd });
    const answer = answers[args.slice(0, 2).join(" ")];
    if (!answer) throw new Error(`The fake does not know npm ${args.join(" ")}`);
    return answer;
  };
  return { npm, calls };
};

test("the versions on npm: list, single version, unknown package, broken call", () => {
  const listed = fakeNpm({ "view @schlenkr/ragents": { status: 0, stdout: `["0.1.0","0.2.0"]\n`, stderr: "" } });
  assert.deepEqual(publishedVersions(PACKAGE_NAME, listed.npm), ["0.1.0", "0.2.0"]);
  assert.deepEqual(listed.calls[0]!.args, ["view", PACKAGE_NAME, "versions", "--json"]);
  const single = fakeNpm({ "view @schlenkr/ragents": { status: 0, stdout: `"0.1.0"\n`, stderr: "" } });
  assert.deepEqual(publishedVersions(PACKAGE_NAME, single.npm), ["0.1.0"]);
  const unknown = fakeNpm({ "view @schlenkr/ragents": { status: 1, stdout: "", stderr: `npm error code E404\nnpm error 404 Not found` } });
  assert.deepEqual(publishedVersions(PACKAGE_NAME, unknown.npm), []);
  const broken = fakeNpm({ "view @schlenkr/ragents": { status: 1, stdout: "", stderr: "npm error network ECONNREFUSED" } });
  assert.throws(() => publishedVersions(PACKAGE_NAME, broken.npm), /ECONNREFUSED/);
});

test("the highest published version is the one a user gets", () => {
  const listed = fakeNpm({ "view @schlenkr/ragents": { status: 0, stdout: `["0.1.0","0.2.0","0.1.9"]\n`, stderr: "" } });
  assert.equal(latestPublishedVersion(listed.npm), "0.2.0");
  const unknown = fakeNpm({ "view @schlenkr/ragents": { status: 1, stdout: "", stderr: "npm error code E404" } });
  assert.equal(latestPublishedVersion(unknown.npm), undefined);
});

test("the package version also goes into the extension so that it fetches the matching one without a checkout", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "publish-package-")), "package.json");
  const original = `{\n  "name": "ragents-vscode",\n  "version": "0.1.0",\n  "ragents": {\n    "packageVersion": "0.1.1"\n  }\n}\n`;
  writeFileSync(file, original);
  writeHostPackageVersion(file, "0.1.2");
  assert.equal(readFileSync(file, "utf8"), original.replace(`"packageVersion": "0.1.1"`, `"packageVersion": "0.1.2"`));
  assert.equal(readVersion(file), "0.1.0", "the extension's version stays its own");
  writeFileSync(file, `{\n  "name": "ragents-vscode"\n}\n`);
  assert.throws(() => writeHostPackageVersion(file, "0.1.2"), /ragents\.packageVersion cannot be found/);
});

test("the plan rejects what must not be published", () => {
  assert.deepEqual(publishPlan(manifest(), ["0.0.9"], "0.1.0"), { name: PACKAGE_NAME, version: "0.1.0", hostVersion: "a".repeat(40) });
  assert.deepEqual(publishPlan(manifest(), [], "0.1.0"), { name: PACKAGE_NAME, version: "0.1.0", hostVersion: "a".repeat(40) });
  assert.throws(() => publishPlan(manifest(), ["0.0.9", "0.1.0"], "0.1.0"), /is already on npm \(there: 0\.0\.9, 0\.1\.0\).*raise version/s);
  assert.throws(() => publishPlan(manifest({ name: "ragents" }), [], "0.1.0"), /is named ragents, but @schlenkr\/ragents is published/);
  assert.throws(() => publishPlan(manifest({ publishConfig: undefined }), [], "0.1.0"), /publishConfig\.access/);
  assert.throws(() => publishPlan(manifest(), [], "new"), /is not a version/);
  assert.throws(() => publishPlan(manifest(), [], "0.1.1"), /does not match the release/);
  assert.throws(() => publishPlan(manifest({ ragents: {} }), [], "0.1.0"), /ragents\.hostVersion/);
});

test("the published name matches the host variant", () => {
  const hostVersion = "a".repeat(40);
  const headless = manifest({ name: HEADLESS_PACKAGE_NAME, ragents: { hostVersion, headless: true } });
  assert.deepEqual(publishPlan(headless, [], "0.1.0"), { name: HEADLESS_PACKAGE_NAME, version: "0.1.0", hostVersion });
  assert.throws(() => publishPlan(headless, ["0.1.0"], "0.1.0"), /ragents-headless@0.1.0 is already on npm/);
  assert.throws(() => publishPlan(manifest({ name: HEADLESS_PACKAGE_NAME }), [], "0.1.0"), /is named/);
  assert.throws(() => publishPlan(manifest({ ragents: { hostVersion, headless: true } }), [], "0.1.0"), /is named/);
  assert.throws(() => publishPlan(manifest({ ragents: { hostVersion } }), [], "0.1.0"), /ragents\.headless/);
});

test("the next version comes from the published list, a higher one in package.json wins", () => {
  const listed = fakeNpm({ "view @schlenkr/ragents": { status: 0, stdout: `["0.1.0","0.1.1"]\n`, stderr: "" } });
  const published = publishedVersions(PACKAGE_NAME, listed.npm);
  assert.deepEqual(nextVersion("0.1.1", published), { version: "0.1.2", latest: "0.1.1" });
  assert.deepEqual(nextVersion("0.2.0", published), { version: "0.2.0", latest: "0.1.1" });
  const unknown = fakeNpm({ "view @schlenkr/ragents": { status: 1, stdout: "", stderr: "npm error code E404" } });
  assert.deepEqual(nextVersion("0.1.0", publishedVersions(PACKAGE_NAME, unknown.npm)), { version: "0.1.0" });
  assert.equal(versionLine({ version: "0.1.2", latest: "0.1.1" }), "== Version 0.1.2, last published 0.1.1");
  assert.equal(versionLine({ version: "0.1.0" }), "== Version 0.1.0, nothing published yet");
});

test("npm package and VS Code extension get one version above both local versions and the published ones", () => {
  assert.deepEqual(releaseVersion(["0.1.7", "0.1.6"], ["0.1.6", "0.1.7"]), { version: "0.1.8", latest: "0.1.7" });
  assert.deepEqual(releaseVersion(["0.1.7", "0.1.9"], ["0.1.7"]), { version: "0.1.9", latest: "0.1.7" });
});

test("only the line with version is written, the dry run only computes", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "publish-package-")), "package.json");
  const original = `{\n  "name": "ragents",\n  "version": "0.1.1",\n  "engines": { "version": "whatever" },\n\t"license": "PolyForm-Shield-1.0.0"\n}\n`;
  writeFileSync(file, original);
  assert.equal(readVersion(file), "0.1.1");
  const { npm } = fakeNpm({ "view @schlenkr/ragents": { status: 0, stdout: `["0.1.1"]\n`, stderr: "" } });
  const next = nextVersion(readVersion(file), publishedVersions(PACKAGE_NAME, npm));
  assert.equal(next.version, "0.1.2");
  assert.equal(readFileSync(file, "utf8"), original);
  writeVersion(file, next.version);
  assert.equal(readFileSync(file, "utf8"), original.replace(`"version": "0.1.1"`, `"version": "0.1.2"`));
});

test("every error message is one line", () => {
  assert.equal(oneLine("npm error code E404\n\n  npm error 404 Scope not found\n"), "npm error code E404; npm error 404 Scope not found");
});
