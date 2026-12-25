import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hostWebDirectory, hostWebProblem } from "../../apps/server/src/host-web.ts";
import { buildPlugins } from "../../apps/server/src/plugin-build/build.ts";
import { announcement, assertGreetingServed, GREETING_PLUGIN, isolatedDirectory, profileSource, stopChild, writeFiles } from "../../apps/server/tests/foreign-plugin-fixture.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("a server distributes a profile with a foreign bundle; connect fetches it into an empty folder and starts it with its host's web app", { timeout: 180_000 }, async () => {
  const problem = hostWebProblem(hostWebDirectory(root), root, true);
  assert.equal(problem, undefined, `${problem}; run pnpm build:web first`);
  const directory = isolatedDirectory("ragents-connect-start-");
  const children: ChildProcess[] = [];
  try {
    const source = writeFiles(path.join(directory, "sources", "acme.greeting"), GREETING_PLUGIN);
    const profiles = path.join(directory, "workshop");
    const [outcome] = await buildPlugins([source], { out: path.join(profiles, "dist", "plugins"), typecheck: false });
    assert.equal(outcome?.kind, "built", outcome?.kind === "failed" ? outcome.problems.join("\n") : "");
    const builtIns = ["ragents.orchestration", "ragents.workspace", "ragents.product"];
    writeFileSync(path.join(profiles, "ragents.config.workshop-client.ts"), profileSource("workshop-client", [...builtIns, "./dist/plugins/acme.greeting"]));
    const serverProfile = path.join(profiles, "ragents.config.workshop.ts");
    writeFileSync(serverProfile, profileSource("workshop", [...builtIns, "ragents.profile-distribution"],
      `"ragents.profile-distribution": { CLIENT_PROFILE_FILE: "./ragents.config.workshop-client.ts" },`));

    const environment = { ...process.env, ACME_MODEL_KEY: "not-a-real-key", RAGENTS_DEV: "" };
    const server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--port", "0"], {
      cwd: path.join(root, "apps/server"),
      env: { ...environment, PRODUCT_PROFILE: "workshop", PRODUCT_PROFILE_FILE: serverProfile, DATA_DIR: path.join(directory, "server-data") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(server);
    const distributing = await announcement(server, []);

    const home = path.join(directory, "home");
    mkdirSync(home);
    const connectOutput: string[] = [];
    const connect = spawn(process.execPath, ["--import", "tsx", "../../scripts/remote/connect.ts", distributing.url, "--port", "0"], {
      cwd: path.join(root, "apps/server"),
      env: { ...environment, HOME: home, RAGENTS_TOKEN: distributing.token },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(connect);
    const client = await announcement(connect, connectOutput);
    assert.ok(connectOutput.some((line) => line.includes("== Profile workshop-client from server") && line.includes("(fetched)")), connectOutput.join("\n"));

    const cache = path.join(home, ".local/share/ragents/remote", `127.0.0.1-${new URL(distributing.url).port}`, "workshop-client", "profiles");
    const [revision] = readdirSync(cache);
    assert.ok(revision, "connect stores the version in the empty data folder");
    assert.equal(existsSync(path.join(cache, revision, "ragents.config.workshop-client.ts")), true);
    assert.equal(existsSync(path.join(cache, revision, "dist/plugins/acme.greeting/ragents-bundle.json")), true, "the foreign bundle comes ready-made in the archive");
    assert.equal(existsSync(path.join(cache, revision, "web")), false, "the archive carries no web app");
    await assertGreetingServed(client, hostWebDirectory(root));
  } finally {
    for (const child of children.reverse()) await stopChild(child);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("ragents start keeps an embedded host out of the host list and accepts its data folder inside a project", { timeout: 60_000 }, async () => {
  const directory = isolatedDirectory("ragents-embedded-start-");
  let host: ChildProcess | undefined;
  try {
    const project = path.join(directory, "project");
    const home = path.join(directory, "home");
    mkdirSync(home);
    mkdirSync(project);
    writeFileSync(path.join(project, "package.json"), '{"type":"module"}');
    const profile = path.join(project, "ragents.config.workshop.ts");
    writeFileSync(profile, profileSource("workshop", ["ragents.orchestration", "ragents.workspace", "ragents.product"]));
    host = spawn(process.execPath, ["--import", "tsx", "../../scripts/remote/start.ts", profile, "--port", "0", "--no-web"], {
      cwd: path.join(root, "apps/server"),
      env: { ...process.env, ACME_MODEL_KEY: "not-a-real-key", RAGENTS_DEV: "", HOME: home, DATA_DIR: path.join(project, "data"), RAGENTS_HOST_KIND: "embedded" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await announcement(host, []);
    assert.equal(existsSync(path.join(project, "data")), true);
    assert.equal(existsSync(path.join(home, ".local/share/ragents/hosts")), false);
  } finally {
    if (host) await stopChild(host);
    rmSync(directory, { recursive: true, force: true });
  }
});
