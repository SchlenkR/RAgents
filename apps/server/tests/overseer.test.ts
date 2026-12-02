import { modelProviderEnvironment } from "./fixtures/profile-composition/profiles.ts";
import { setupPackageFiles } from "./actor-programs-fixture.ts";
import { actorProgramsToken } from "../src/plugin-support/actor-programs/service.ts";
import { ActorProgramRuntime } from "../../../plugins/ragents.actor-programs/server/runtime.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Type } from "typebox";
import { orchestrationFunctions } from "../../../plugins/ragents.orchestration/server/functions.ts";
import { createAccessContext, DomainError, ScriptDriver, PluginHost, type AccessContext } from "@ragents/engine";
import { plugin } from "../../../plugins/ragents.overseer/server/index.ts";
import { RunDirectory } from "../../../plugins/ragents.overseer/server/run-directory.ts";
import { overseerContracts } from "../../../plugins/ragents.overseer/contract.ts";
import { coordinatorRunId } from "../../../plugins/ragents.overseer/server/coordinator.ts";
import { methodContext } from "./rpc-fixture.ts";
import { globalChatToken, runManagementToken, type RunManagement } from "../src/ragents/global-chat.ts";
import { productRuntimeToken } from "../src/ragents/product-runtime.ts";
import { workspaceRuntimeToken } from "../src/ragents/workspace-runtime.ts";
import { sandboxServicesToken } from "../src/plugin-support/workspace-sandbox-host.ts";
import { parseJournalRecord } from "../../../packages/ragents/src/runtime/journal-storage.ts";
import { project } from "../../../packages/ragents/src/domain/projection.ts";
import { chatProduct } from "./fixtures/chat-product.ts";

const dataDirectory = await mkdtemp(path.join(tmpdir(), "ragents-overseer-"));
process.env.DATA_DIR = dataDirectory;
process.env.PRODUCT_PROFILE = "core";
process.env.PRODUCT_ID = "test";
process.env.PRODUCT_TITLE = "Test";
Object.assign(process.env, modelProviderEnvironment);
const { RunSessionProvider } = await import("../src/provider.ts");
const OVERSEER_RUN_ID = coordinatorRunId(null);

test("run references survive sorting, deletion and restart; duplicate titles require a short reference", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ragents-run-directory-"));
  try {
    const file = path.join(root, "references.json");
    const directory = new RunDirectory(file);
    const one = { id: "first-run", title: "Analysis", updatedAt: 1 };
    const two = { id: "second-run", title: "Analysis", updatedAt: 2 };
    assert.deepEqual((await directory.describe([one, two])).map((entry) => entry.reference), ["Run 1", "Run 2"]);
    assert.deepEqual((await directory.describe([two, one])).map((entry) => entry.reference), ["Run 2", "Run 1"]);
    await assert.rejects(directory.resolve("Analysis", [one, two]), /ambiguous.*Run 1.*Run 2/);
    assert.equal((await directory.resolve("Run 2", [one, two])).id, two.id);
    const restored = new RunDirectory(file);
    assert.equal((await restored.resolve("Analysis", [two])).reference, "Run 2");
    await assert.rejects(restored.resolve("Run 1", [two]), /unknown.*Run 2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("global coordinator persists separately and manages ordinary runs through the normal startup and stop lifecycle", async () => {
  let management: RunManagement;
  let workspaceResolutions = 0;
  let preparations = 0;
  const createProvider = () => new RunSessionProvider((bridges) => {
    management = bridges.sessions!();
    const host = new PluginHost({ product: { id: "test", title: "Test" }, dataDirectory });
    host.provideHost(runManagementToken, () => management);
    host.register({
      manifest: { id: "test.product" },
      register: (registration) => {
        registration.provide(productRuntimeToken, {
          ...chatProduct("manual"),
          roleFor: (view, actor) => view.primaryActorId === actor.id ? "primary" : "worker",
          contract: () => "Product-specific contract",
          promptComposition: "test",
          systemPrompts: () => ({ mode: "fixed", options: [], defaultIds: [], shareDefault: false }),
        });
        registration.provide(workspaceRuntimeToken, {
          describe: () => ({ mode: "test", directoryPattern: dataDirectory }),
          resolve: async () => {
            workspaceResolutions += 1;
            return { cwd: dataDirectory, currentRoot: async () => dataDirectory, runOperation: (operation) => operation() };
          },
        });
        registration.provide(sandboxServicesToken, {
          serverProcessContextFor: async (runId) => ({ runId, cwd: dataDirectory, root: dataDirectory, home: dataDirectory, env: { ...process.env } }),
          registerWorkspaceRoot: () => {},
          execute: async () => null,
          shutdown: async () => {},
        });
        registration.provide(actorProgramsToken, new ActorProgramRuntime({
          runtime: bridges.runtime,
          agentToolsFor: async (runId, actorId, provisional) => {
            const view = bridges.runtime().view(runId);
            const actor = provisional ?? view.actors.find((entry) => entry.id === actorId)!;
            return orchestrationFunctions().filter((tool) => tool.available(actor, view));
          },
          askService: () => ({ask: async () => {throw new Error("Unexpected question");}}),
          reservedToolNames: () => [],
          serverProcessContextFor: async (runId) => ({runId, cwd: dataDirectory, root: dataDirectory, home: dataDirectory, env: {...process.env}}),
          isolatedSandbox: async () => undefined,
          operations: {list: () => [], operation: () => undefined, invoke: async () => {throw new Error("Unexpected operation");}},
          directoryFor: (runId) => path.join(dataDirectory, "programs", runId),
          scriptSources: () => undefined,
          sharedPackage: () => undefined,
          ownerAccess: () => createAccessContext({enabled: false, user: null}),
          workspaceRoots: async () => ({read: [dataDirectory], write: [dataDirectory]}),
          triggers: {prepareRun: async () => undefined, interrupt: async () => {throw new Error("Unexpected trigger interrupt");}},
        }));
        registration.script({id: "test.script", create: ({runtime}) => ({driver: new ScriptDriver({runtime})})});
        registration.profiles({
          id: "test.profiles", models: () => [],
          profiles: () => [{ name: "manual", description: "Manual", driver: "manual", turnTimeoutMs: null, isolateWorkspace: false }],
        });
        registration.startOptions({
          id: "test.language", schema: Type.String(), selectable: () => true,
          defaultValue: () => "de", accept: (value) => {
            if (value !== "de" && value !== "en") throw new Error("Valid languages: de, en");
            return value;
          }, describe: () => ({ options: ["de", "en"] }),
        }, {
          id: "test.machine", schema: Type.String(), selectable: () => true,
          defaultValue: () => "server", accept: (value) => value, describe: () => ({ options: ["server", "workstation"] }),
          ownerOnly: (value) => value === "workstation",
        });
        registration.startEntries({
          id: "test.script", action: "script", title: "Test script", description: "Build a run",
          script: {
            handle: "setup", files: setupPackageFiles(), programs: [],
          },
        }, {
          id: "test.english", action: "script", title: "English script", description: "Always in English",
          fixedStartOptions: { "test.language": "en" },
          script: {
            handle: "setup", files: setupPackageFiles(), programs: [],
          },
        }, {
          id: "test.broken", action: "script", title: "Broken script", description: "Fail the compiler",
          script: {
            handle: "broken", files: setupPackageFiles("this is not typescript"), programs: [],
          },
        });
        registration.lifecycle({ id: "test.lifecycle", prepareSession: () => { preparations += 1; } });
      },
    });
    host.register(plugin.create(host));
    host.seal();
    return host;
  }, undefined);
  let provider = createProvider();
  const call = async <C extends { id: string }>(contract: C, input: unknown, access?: AccessContext): Promise<Record<string, unknown>> => {
    const found = provider.plugins.methods.find(contract.id);
    if (!found) throw new Error(`The method ${contract.id} is not registered`);
    return await found.contribution.execute(input as never, methodContext(access)) as Record<string, unknown>;
  };
  try {
    await provider.init();
    const guest = createAccessContext({ enabled: false, user: { id: "guest", label: "Guest", rights: ["ragents.overseer.read"] } });
    for (const access of [undefined, guest]) assert.deepEqual(await call(overseerContracts.coordinator, {}, access), { runId: OVERSEER_RUN_ID }, "without sign-in exactly one coordinator");
    const global = await provider.get(OVERSEER_RUN_ID);
    global.send("Show my runs");
    await (global as { settle(): Promise<void> }).settle();
    const globalView = management!.view(OVERSEER_RUN_ID);
    const primary = globalView.actors.find((actor) => actor.id === globalView.primaryActorId);
    assert.ok(primary && primary.kind === "agent");
    assert.deepEqual(primary.toolNames, provider.plugins.service(globalChatToken).toolNames);
    assert.equal(primary.definition, "manual");
    const globalPolicy = provider.plugins.service(globalChatToken);
    assert.match(globalPolicy.prompt(globalPolicy.toolNames), /global coordinator/);
    assert.equal(workspaceResolutions, 0, "global chat does not allocate a product workspace");
    assert.equal(preparations, 0, "global chat does not prepare product runs");
    assert.deepEqual(await provider.list(), []);
    await assert.rejects(provider.delete(OVERSEER_RUN_ID), /cannot be deleted/);

    const largeInput = "Analyze " + "the complete content. ".repeat(300).trimEnd();
    const created = await call(overseerContracts.createRun, { title: "Analysis", message: largeInput, options: { "test.language": "en" } });
    const runId = created.runId as string;
    assert.equal(created.title, "Analysis");
    assert.equal(created.reference, "Run 1");
    assert.equal(created.accepted, true);
    const runView = management!.view(runId);
    assert.ok(runView.inputs.some((input) => input.content === largeInput));
    const runDirectory = path.join(dataDirectory, "runs", runId);
    const payloadFiles = await readdir(path.join(runDirectory, "payloads"));
    assert.ok(payloadFiles.length > 0);
    assert.equal((await readFile(path.join(runDirectory, "journal.jsonl"), "utf8")).includes(largeInput), false);
    assert.equal(provider.startOptions(runId, null)[0].value, "en");
    assert.equal(workspaceResolutions, 1);
    assert.equal((await provider.list()).length, 1);

    const firstPage = await call(overseerContracts.readEvents, { run: "Analysis", limit: 2 });
    assert.equal(firstPage.hasMore, true);
    const nextPage = await call(overseerContracts.readEvents, { run: "Run 1", after: firstPage.nextAfter });
    assert.ok((nextPage.events as Array<{ sequence: number }>).every((event) => event.sequence > Number(firstPage.nextAfter)));
    assert.ok((nextPage.events as Array<{ payload: { content?: string } }>).some((event) => event.payload.content === largeInput));
    await call(overseerContracts.sendMessage, { run: "Run 1", message: "Check the result" });
    assert.ok(management!.view(runId).inputs.some((input) => input.content === "Check the result"));
    const stopped = await call(overseerContracts.stopRun, { run: "Analysis" });
    assert.equal(stopped.stopped, true);
    assert.equal(management!.view(runId).primaryActorId, runView.primaryActorId);

    const script = await call(overseerContracts.createRun, { title: "Prepared run", script: "Test script", parameters: { topic: "Test" } });
    const scriptView = management!.view(script.runId as string);
    assert.equal(scriptView.title, "Prepared run");
    assert.ok(scriptView.actors.some((actor) => actor.kind === "script"));
    assert.deepEqual(JSON.parse(scriptView.inputs[0].content).parameters, { topic: "Test" });
    await assert.rejects(call(overseerContracts.createRun, { title: "Error", script: "Missing" }), /Valid titles and ids.*Test script/);
    await assert.rejects(call(overseerContracts.createRun, { title: "Error", message: "Hi", options: { "test.language": "xx" } }), /Valid languages/);
    await assert.rejects(call(overseerContracts.createRun, { title: "Compiler error", script: "Broken script" }), /Build failed|Expected/);
    const invalid = (pattern: RegExp) => (error: unknown) => error instanceof DomainError && error.code === "parameters-invalid" && pattern.test(error.message);
    const listedRuns = async () => (await provider.list()).length;
    const runsBeforeRefusal = await listedRuns();
    await assert.rejects(call(overseerContracts.createRun, { title: "Refused", script: "Test script", parameters: { color: "red" } }), invalid(/parameters has unknown field color\. Its parameters: topic \(string, optional\)\.$/));
    await assert.rejects(call(overseerContracts.createRun, { title: "Refused", script: "Test script", parameters: { topic: 3 } }), invalid(/topic must be string, got 3/));
    assert.equal(await listedRuns(), runsBeforeRefusal, "a refused start creates no run");
    await assert.rejects(call(overseerContracts.createRun, { title: "Contradiction", script: "English script", options: { "test.language": "de" } }), (error: unknown) =>
      error instanceof DomainError && error.code === "start-option-fixed" && error.message.includes("English script"));
    const english = await call(overseerContracts.createRun, { title: "English", script: "English script" });
    assert.equal(provider.startOptions(english.runId as string, null)[0]!.value, "en", "the template fixes the language");

    const packageDirectory = path.join(dataDirectory, "own-setup");
    await mkdir(packageDirectory);
    await writeFile(path.join(packageDirectory, "RUN.md"), "---\ntitle: Local package\ndescription: Own run setup\n---\n");
    for (const file of setupPackageFiles()) {
      const target = path.join(packageDirectory, file.path);
      await mkdir(path.dirname(target), {recursive: true});
      await writeFile(target, file.content);
    }
    const local = await call(overseerContracts.createRun, { title: "Own setup", packageDirectory, parameters: { topic: "Local" } });
    const localView = management!.view(local.runId as string);
    assert.equal(localView.title, "Own setup");
    assert.ok(localView.actors.some((actor) => actor.kind === "script" && actor.handle === "own-setup"));
    assert.deepEqual(JSON.parse(localView.inputs[0]!.content).parameters, { topic: "Local" });
    assert.ok(!provider.plugins.startEntries.describe().some((entry) => entry.title === "Local package"));
    const runsBeforePackageRefusal = await listedRuns();
    await assert.rejects(call(overseerContracts.createRun, { title: "Refused package", packageDirectory, parameters: { topic: ["Local"] } }), invalid(/topic must be string/));
    assert.equal(await listedRuns(), runsBeforePackageRefusal, "a refused package start creates no run either");

    const bound = await call(overseerContracts.createRun, { title: "On the workstation", message: "Build", options: { "test.machine": "workstation" } });
    const admin = createAccessContext({ enabled: true, user: { id: "root", label: "Root", rights: ["*"] } });
    await assert.rejects(call(overseerContracts.sendMessage, { run: bound.reference, message: "Foreign task" }, admin), (error: unknown) =>
      error instanceof DomainError && error.code === "run-owner-only" && error.status === 403);
    assert.ok(!management!.view(bound.runId as string).inputs.some((input) => input.content === "Foreign task"));
    assert.equal((await call(overseerContracts.readRun, { run: bound.reference }, admin)).id, bound.runId);
    assert.equal((await call(overseerContracts.stopRun, { run: bound.reference }, admin)).stopped, true);

    const alice = createAccessContext({ enabled: true, user: { id: "alice", label: "Alice", rights: ["runs.read", "runs.write", "runs.create"] } });
    const bob = createAccessContext({ enabled: true, user: { id: "bob", label: "Bob", rights: ["runs.read", "runs.write", "runs.create"] } });
    const ownRuns = [
      await call(overseerContracts.createRun, { title: "From Alice", message: "Build" }, alice),
      await call(overseerContracts.createRun, { title: "Script from Alice", script: "Test script" }, alice),
      await call(overseerContracts.createRun, { title: "Package from Alice", packageDirectory }, alice),
    ];
    for (const own of ownRuns) {
      assert.equal(provider.runOwner(own.runId as string), "alice", `${String(own.title)} belongs to the caller`);
      assert.equal((await call(overseerContracts.readRun, { run: own.runId }, alice)).id, own.runId);
      await assert.rejects(call(overseerContracts.readRun, { run: own.runId }, bob), (error: unknown) =>
        error instanceof DomainError && error.code === "run-not-found");
    }
    assert.deepEqual((await call(overseerContracts.listRuns, {}, alice) as unknown as Array<{ runId: string }>).map((entry) => entry.runId).sort(),
      ownRuns.map((own) => own.runId as string).sort());
    await call(overseerContracts.sendMessage, { run: ownRuns[0]!.runId, message: "Continue, Alice" }, alice);
    assert.ok(management!.view(ownRuns[0]!.runId as string).inputs.some((input) => input.content === "Continue, Alice"));

    await provider.shutdown();
    provider = createProvider();
    await provider.init();
    const restored = await provider.get(OVERSEER_RUN_ID);
    const history: unknown[] = [];
    const unsubscribe = restored.subscribe((event) => history.push(event));
    unsubscribe();
    assert.ok(history.some((event) => (event as { kind: string; text?: string }).kind === "user" && (event as { text: string }).text === "Show my runs"));
    assert.ok((await provider.list()).every((run) => run.id !== OVERSEER_RUN_ID));
    assert.equal((await call(overseerContracts.readEvents, { run: "Run 1", limit: 1 })).runId, runId);
    assert.ok(management!.view(runId).inputs.some((input) => input.content === largeInput));
    await provider.delete(runId);
    assert.ok((await provider.list()).every((run) => run.id !== runId));
    await provider.deletion(runId);
    const archiveDirectory = path.join(dataDirectory, "archive", runId, "run");
    assert.deepEqual(await readdir(path.join(archiveDirectory, "payloads")), payloadFiles);
    const archivedLines = (await readFile(path.join(archiveDirectory, "journal.jsonl"), "utf8")).trim().split("\n");
    const archivedEvents = archivedLines.flatMap((line, index) => parseJournalRecord(line, archiveDirectory, `archive:${index + 1}`).events);
    assert.ok([...project(archivedEvents)!.inputs.values()].some((input) => input.content === largeInput));
    await assert.rejects(readdir(runDirectory), { code: "ENOENT" });
  } finally {
    await provider.shutdown();
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
