import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { hostDataDirectory } from "@ragents/workspace-executor";
import { assertDataDirectoryIsolated, dataDirectoryFor, defaultDataDirectory, ownedByApplication } from "../src/data-directory.ts";

const fixture = async (t: TestContext) => {
  const directory = await mkdtemp(path.join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), "ragents-data-directory-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
};

test("the default isolates profiles below the user data directory", () => {
  assert.equal(defaultDataDirectory("team"), path.join(homedir(), ".local/share/ragents/team"));
  assert.equal(defaultDataDirectory("core", "/test/user"), "/test/user/.local/share/ragents/core");
  for (const profile of ["", ".", "..", "../team", "core/other", "/team", "core\\other"]) {
    assert.throws(() => defaultDataDirectory(profile, "/test/user"), undefined, profile);
  }
});

test("with an own home DATA_DIR must not lead back to the user's data folder", () => {
  const shared = path.join(homedir(), ".local/share/ragents/team");
  const environment = { RAGENTS_HOME: "/srv/acme/ragents" };
  assert.throws(() => dataDirectoryFor("team", shared, environment), /DATA_DIR points to the user's data folder/);
  assert.equal(dataDirectoryFor("team", shared, {}), shared);
  assert.equal(dataDirectoryFor("team", "/srv/acme/data", environment), "/srv/acme/data");
  assert.equal(dataDirectoryFor("team", shared, { RAGENTS_HOME: shared }), shared);
});

test("a link does not lead an own home back into the user's data folder", async (t) => {
  const directory = await fixture(t);
  const [user, home, link] = [path.join(directory, "user"), path.join(directory, "acme"), path.join(directory, "data")];
  const previous = process.env.HOME;
  t.after(() => { process.env.HOME = previous; });
  await mkdir(path.join(user, ".local/share/ragents"), { recursive: true });
  await symlink(path.join(user, ".local/share/ragents"), link);
  process.env.HOME = user;
  const environment = { RAGENTS_HOME: home, DATA_DIR: path.join(link, "core") };
  assert.throws(() => dataDirectoryFor("core", environment.DATA_DIR, environment), /DATA_DIR points to the user's data folder/);
  assert.throws(() => hostDataDirectory(environment), /DATA_DIR points to the user's data folder/);
  assert.equal(hostDataDirectory({ DATA_DIR: environment.DATA_DIR }), environment.DATA_DIR);
});

test("an own home or an embedded host belongs to an application", () => {
  assert.equal(ownedByApplication({}), false);
  assert.equal(ownedByApplication({ RAGENTS_HOST_KIND: "server" }), false);
  assert.equal(ownedByApplication({ RAGENTS_HOST_KIND: "embedded" }), true);
  assert.equal(ownedByApplication({ RAGENTS_HOME: "/srv/acme/ragents" }), true);
});

test("an isolated directory and its nonexistent descendants are accepted without creating them", async (t) => {
  const directory = await fixture(t);
  await assertDataDirectoryIsolated(directory);
  const missing = path.join(directory, "profile", "sessions", "run");
  await assertDataDirectoryIsolated(missing);
  await assert.rejects(realpath(missing), { code: "ENOENT" });
});

test("project markers reject the data directory itself and nested nonexistent paths", async (t) => {
  for (const marker of [".git", "pnpm-workspace.yaml", "package.json"]) {
    const directory = await fixture(t);
    await writeFile(path.join(directory, marker), marker === ".git" ? "gitdir: /unused" : "{}");
    for (const target of [directory, path.join(directory, "uncreated", "runtime")]) {
      await assert.rejects(assertDataDirectoryIsolated(target), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(marker), error.message);
        return true;
      });
    }
  }
});

test("a Git directory also prevents project nesting", async (t) => {
  const directory = await fixture(t);
  await mkdir(path.join(directory, ".git"));
  await assert.rejects(assertDataDirectoryIsolated(path.join(directory, "runtime")), /\.git/);
});

test("an innocent-looking symlink into a project cannot bypass physical ancestor checks", async (t) => {
  const directory = await fixture(t);
  const project = path.join(directory, "project");
  await mkdir(path.join(project, "storage"), { recursive: true });
  await writeFile(path.join(project, "pnpm-workspace.yaml"), "packages: []\n");
  const alias = path.join(directory, "outside");
  await symlink(path.join(project, "storage"), alias);
  await assert.rejects(assertDataDirectoryIsolated(alias), /pnpm-workspace\.yaml/);
  await assert.rejects(assertDataDirectoryIsolated(path.join(alias, "missing", "profile")), /pnpm-workspace\.yaml/);
});

test("a project elsewhere in the same temporary parent does not reject isolated sibling data", async (t) => {
  const directory = await fixture(t);
  const project = path.join(directory, "project");
  await mkdir(project);
  await writeFile(path.join(project, "package.json"), "{}");
  await assertDataDirectoryIsolated(path.join(directory, "runtime", "team"));
});

test("filesystem failures and non-directory path segments are not mistaken for missing directories", async (t) => {
  const directory = await fixture(t);
  const file = path.join(directory, "file");
  await writeFile(file, "not a directory");
  await assert.rejects(assertDataDirectoryIsolated(file));
  await assert.rejects(assertDataDirectoryIsolated(path.join(file, "runtime")));
  const loop = path.join(directory, "loop");
  await symlink(loop, loop);
  await assert.rejects(assertDataDirectoryIsolated(path.join(loop, "runtime")));
});
