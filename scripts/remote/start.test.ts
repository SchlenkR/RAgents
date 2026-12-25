import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

process.env.PRODUCT_PROFILE = "core";
process.env.PRODUCT_ID = "ragents";
process.env.PRODUCT_TITLE = "RAgents";
const { cachedProfiles, parseArguments, selectCachedProfile } = await import("./start.ts");
const { localProfile } = await import("../../apps/server/src/profile-target.ts");
const { noteHost, readHostRecord } = await import("../../apps/server/src/host-record.ts");
const { PACKAGED_PROFILES } = await import("../package/build-package.ts");

const temporary = async (t: TestContext): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "ragents-start-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
};

test("start takes a profile name or a path plus a port, a bind address and --no-web", () => {
  const defaults = { selection: "developer", port: undefined, bindAddress: undefined, noWeb: false, settings: [] };
  assert.deepEqual(parseArguments(["developer"]), defaults);
  assert.deepEqual(parseArguments(["./ragents.config.workshop.ts", "--port", "4733"]), { ...defaults, selection: "./ragents.config.workshop.ts", port: 4733 });
  assert.deepEqual(parseArguments(["--bind-address", "127.0.0.1", "developer"]), { ...defaults, bindAddress: "127.0.0.1" });
  assert.deepEqual(parseArguments(["developer", "--port", "4733", "--bind-address", "::1", "--no-web"]), { ...defaults, port: 4733, bindAddress: "::1", noWeb: true });
  assert.deepEqual(parseArguments(["developer", "--set", "acme.tickets.LABEL=a=b", "--set", "host.TITLE_MODEL=small"]).settings.map(({ path, value }) => [path, value]),
    [["acme.tickets.LABEL", "a=b"], ["host.TITLE_MODEL", "small"]]);
  assert.throws(() => parseArguments(["developer", "--port", "4733", "--set", "host.PORT=4734"]), /--set host\.PORT and --port name the same value/);
  assert.throws(() => parseArguments([]), /The profile name is missing/);
  assert.throws(() => parseArguments(["a", "b"]), /Unknown argument: b/);
  assert.throws(() => parseArguments(["a", "--port", "no"]), /needs an integer/);
  assert.throws(() => parseArguments(["a", "--bind-address"]), /--bind-address needs an IPv4 or IPv6 address/);
  assert.throws(() => parseArguments(["a", "--bind-address", "example.com"]), /--bind-address needs an IPv4 or IPv6 address.*not "example\.com"/);
});

test("a name finds the profile next to the host, a path finds your own profile anywhere on disk", async (t) => {
  const root = await temporary(t);
  for (const profile of PACKAGED_PROFILES) await writeFile(path.join(root, `ragents.config.${profile}.ts`), "export const config = {};\n");
  assert.deepEqual(localProfile("developer", root), { profile: "developer", profileFile: path.join(root, "ragents.config.developer.ts") });
  assert.equal(localProfile("workshop-client", root), undefined, "an unknown name comes from the cache, not from the host");

  const own = path.join(root, "workshop", "ragents.config.workshop.ts");
  await mkdir(path.dirname(own), { recursive: true });
  await writeFile(own, "export const config = {};\n");
  assert.deepEqual(localProfile(own, root), { profile: "workshop", profileFile: own });
  assert.deepEqual(localProfile("./workshop/ragents.config.workshop.ts", root, root), { profile: "workshop", profileFile: own });
});

test("a profile file that does not exist or is named differently says so at start", async (t) => {
  const root = await temporary(t);
  assert.throws(() => localProfile("./arbitrary.ts", root, root), /is named ragents\.config\.<profile>\.ts, not arbitrary\.ts/);
  assert.throws(() => localProfile("./ragents.config.doesnotexist.ts", root, root), /The profile file is missing/);
});

test("the fetched versions come from the data folder and are selected by their profile name", async (t) => {
  const dataRoot = await temporary(t);
  assert.deepEqual(await cachedProfiles(dataRoot), []);
  const folder = path.join(dataRoot, "remote", "ragents.example.com", "workshop-client");
  await mkdir(folder, { recursive: true });
  const cached = {
    serverUrl: "https://ragents.example.com",
    profile: "workshop-client",
    version: "abc",
    profileFile: path.join(folder, "profiles/abc/ragents.config.workshop-client.ts"),
    dataDirectory: path.join(folder, "data"),
  };
  await writeFile(path.join(folder, "current.json"), `${JSON.stringify(cached, null, 2)}\n`);
  assert.deepEqual(await cachedProfiles(dataRoot), [cached]);
  assert.deepEqual(selectCachedProfile([cached], "workshop-client"), cached);
  assert.throws(() => selectCachedProfile([cached], "core"), /is not in the cache.*workshop-client/s);
  assert.throws(() => selectCachedProfile([], "core"), /No profile has been fetched yet/);
});

test("start records the host in the profile's data folder; a port 0 cannot be recorded", async (t) => {
  const directory = await temporary(t);
  assert.equal(noteHost("workshop", directory, 0), undefined);
  noteHost("workshop", directory, 4711)!(4242);
  const noted = readHostRecord(directory)!;
  assert.equal(noted.profile, "workshop");
  assert.equal(noted.url, "http://localhost:4711");
  assert.equal(noted.pid, 4242);
  assert.equal(noted.log, path.join(directory, "logs", "server.log"));
});

test("the remembered address of a host names the interface it is bound to", async (t) => {
  const directory = await temporary(t);
  noteHost("workshop", directory, 4711, "127.0.0.1")!(4242);
  assert.equal(readHostRecord(directory)!.url, "http://127.0.0.1:4711");
  noteHost("workshop", directory, 4711, "::1")!(4242);
  assert.equal(readHostRecord(directory)!.url, "http://[::1]:4711");
  noteHost("workshop", directory, 4711, "0.0.0.0")!(4242);
  assert.equal(readHostRecord(directory)!.url, "http://localhost:4711");
});
