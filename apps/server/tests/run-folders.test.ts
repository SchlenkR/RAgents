import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ChannelContributionRegistry, DomainError, MethodContributionRegistry, RpcPeer, createAccessContext } from "@ragents/engine";
import { RunFolderRegistry, runFolderMethods } from "../../../plugins/ragents.workspace/server/run-folders.ts";
import { RpcConnection, RpcDispatcher } from "../src/rpc/dispatcher.ts";

const failsWith = (code: string) => (error: unknown) => error instanceof DomainError && error.code === code;

test("a plugin folder is listed per run, readable with its own right, and never left", async () => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "ragents-run-folder-")));
  try {
    const source = path.join(directory, "source");
    await mkdir(path.join(source, "main"), { recursive: true });
    await writeFile(path.join(source, "main", "readme.md"), "Hello\n");
    await writeFile(path.join(directory, "secret.txt"), "outside\n");
    await symlink(path.join(directory, "secret.txt"), path.join(source, "leak.txt"));

    const folders = new RunFolderRegistry();
    const directoryFor = (runId: string) => runId === "server-run" ? source : undefined;
    folders.register({ id: "example.source", label: "Source", readRight: "runs.read", directoryFor, describe: () => "Fetched today" });
    folders.register({ id: "example.internal", label: "Internal", readRight: "runs.inspect", directoryFor, describe: () => "Internal" });
    assert.throws(() => folders.register({ id: "example.source", label: "Again", readRight: "runs.read", directoryFor, describe: () => "" }), /already registered/);
    assert.throws(() => folders.register({ id: "workspace", label: "Workspace", readRight: "runs.read", directoryFor, describe: () => "" }), /invalid/);

    assert.deepEqual(folders.foldersOf("server-run").map(({ id }) => id), ["example.source", "example.internal"]);
    assert.deepEqual(folders.foldersOf("bound-run"), []);

    const access = createAccessContext({ enabled: false, user: { id: "alice", label: "Alice", rights: ["runs.read"] } });
    const methods = new MethodContributionRegistry();
    methods.register("ragents.workspace", runFolderMethods(folders, (runId) => { if (runId === "foreign-run") throw new DomainError("run-not-found", "Not found", 404); }));
    const dispatcher = new RpcDispatcher({ methods, channels: new ChannelContributionRegistry() });
    const connection = new RpcConnection({ id: "test", access, local: true, peer: new RpcPeer({ send: () => undefined }), streamless: true }, dispatcher);
    const call = (method: string, runId: string, folder: string, target: string) => dispatcher.dispatch(connection, `ragents.workspace.folders.${method}`,
      { runId, folder, path: target }, { id: 1, signal: new AbortController().signal, progress: () => undefined });

    const listing = await call("list", "server-run", "example.source", "main") as { location: string; entries: { name: string }[] };
    assert.equal(listing.location, "Fetched today");
    assert.deepEqual(listing.entries.map(({ name }) => name), ["readme.md"]);
    assert.equal((await call("preview", "server-run", "example.source", "main/readme.md") as { content: string }).content, "Hello\n");
    for (const target of ["../secret.txt", "leak.txt"]) {
      await assert.rejects(call("preview", "server-run", "example.source", target), failsWith("workspace-path-invalid"), target);
    }
    await assert.rejects(call("list", "server-run", "example.internal", ""), failsWith("access-denied"));
    await assert.rejects(call("list", "bound-run", "example.source", ""), failsWith("workspace-folder-not-found"));
    await assert.rejects(call("list", "foreign-run", "example.source", ""), failsWith("run-not-found"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
