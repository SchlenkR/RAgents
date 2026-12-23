import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { startAgentHost } from "@ragents/ahp";
import { chatUri, partText as textOf, sessionUri, TestClient, until } from "../../ragents-ahp/tests/client.ts";
import { ClaudeBackend } from "../src/agent-host/backend.ts";
import { assistant, done, permissionRequest, setup, toolResult, toolUse, type Fake, type Scenario } from "./setup.ts";

const partText = (parts: readonly Parameters<typeof textOf>[0][]): string => parts.map(textOf).join("\n");
const TOKEN = "test-connection-token";

const start = async (t: TestContext, scenario: Scenario = {}, prepare?: (fake: Fake) => void) => {
  const fake = setup(t, scenario);
  prepare?.(fake);
  const dataDirectory = path.join(path.dirname(fake.folder), "data");
  const backend = await ClaudeBackend.start({ homeFolder: fake.folder, dataDirectory, environment: fake.environment });
  const host = await startAgentHost({ backend, dataDirectory, port: 0, token: TOKEN });
  const client = await TestClient.connect(host.url, TOKEN);
  t.after(async () => {
    await client.close();
    await host.close();
    await backend.close();
  });
  return { fake, client, dataDirectory };
};

const prompt = async (client: TestClient, id: string, turnId: string, text: string): Promise<void> => {
  await client.subscribe(chatUri(id));
  client.dispatch(chatUri(id), { type: "chat/turnStarted", turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: "user" } } } as never);
};

const turnCount = (client: TestClient, id: string, count: number) => until(() => client.chat(id).turns.length === count, `${count} finished turns`);

test("models and modes of Claude Code are offered, with the user's own mode first", async (t) => {
  const { client } = await start(t);
  const [agent] = client.root().agents;
  assert.deepEqual([agent?.provider, agent?.displayName, agent?.models.map(({ id }) => id)], ["claude", "RAgents Claude", ["large", "small"]]);
  const { schema } = await client.client.request("resolveSessionConfig", { channel: "ahp-root://" } as never) as { schema: { properties: Record<string, { enum: string[] }> } };
  assert.deepEqual(schema.properties.permissionMode?.enum, ["default", "acceptEdits", "plan", "auto"]);
});

test("a new session asks, waits for approval and shows what the tools did", async (t) => {
  const question = { questions: [{ question: "Which color?", header: "Color", options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cold" }], multiSelect: false }] };
  const { client, fake } = await start(t, { turns: [[
    toolUse("ask", "AskUserQuestion", question),
    permissionRequest("request-ask", "ask", "AskUserQuestion", question),
    toolResult("ask", "Red"),
    toolUse("write", "Write", { file_path: "color.txt", content: "red" }),
    permissionRequest("request-write", "write", "Write", { file_path: "color.txt" }, { permission_suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] }),
    toolResult("write", "Created"),
    assistant([{ type: "text", text: "Finished." }], { uuid: "answer-2" }),
    done,
  ]] });
  const id = randomUUID();
  await client.createSession(id, fake.folder);
  await prompt(client, id, "turn-1", "Pick a color");

  const asked = await until(() => client.chat(id).activeTurn?.responseParts.find((part) => part.kind === "inputRequest"), "the question");
  client.dispatch(chatUri(id), { type: "chat/inputCompleted", requestId: (asked as { request: { id: string } }).request.id, response: "accept",
    answers: { "question-1": { state: "submitted", value: { kind: "selected", value: "Red" } } } } as never);
  await until(() => fake.answerTo("request-ask"), "the answer");
  assert.deepEqual((fake.answerTo("request-ask") as { response: { updatedInput: { answers: unknown } } }).response.updatedInput.answers, { "Which color?": "Red" });

  const tool = () => client.chat(id).activeTurn?.responseParts.flatMap((part) => part.kind === "toolCall" ? [part.toolCall] : []).find(({ toolCallId }) => toolCallId === "write");
  const waiting = await until(() => tool()?.status === "pending-confirmation" && tool(), "the approval");
  assert.deepEqual((waiting as { options?: { id: string }[] }).options?.map((option) => option.id), ["once", "session", "deny"]);
  client.dispatch(chatUri(id), { type: "chat/toolCallConfirmed", turnId: "turn-1", toolCallId: "write", approved: true, confirmed: "user-action", selectedOptionId: "session" } as never);

  await turnCount(client, id, 1);
  assert.equal((fake.answerTo("request-write") as { response: { updatedPermissions: unknown[] } }).response.updatedPermissions.length, 1);
  assert.equal(client.chat(id).turns[0]?.state, "complete");
  assert.match(partText(client.chat(id).turns[0]!.responseParts), /Finished\./);
  const [, session] = fake.received().filter((entry) => Array.isArray(entry.args)) as { args: string[] }[];
  assert.equal(session?.args[session.args.indexOf("--session-id") + 1], id);
});

test("a saved session shows its past without starting Claude Code and continues with the next prompt", async (t) => {
  const id = randomUUID();
  const { client, fake } = await start(t, { turns: [[assistant([{ type: "text", text: "Again." }]), done]] }, (prepared) => prepared.store(id, [
    { type: "user", uuid: "prompt-1", parentUuid: null, cwd: prepared.folder, timestamp: "2030-01-01T10:00:00.000Z", message: { role: "user", content: "Say hello" } },
    { type: "assistant", uuid: "answer-1", parentUuid: "prompt-1", cwd: prepared.folder, timestamp: "2030-01-01T10:00:05.000Z", message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Hello." }], stop_reason: "end_turn" } },
  ]));
  const { items } = await client.client.request("listSessions", { channel: "ahp-root://" } as never) as { items: { resource: string; title: string }[] };
  assert.deepEqual(items.map(({ resource, title }) => [resource, title]), [[sessionUri(id), "Say hello"]]);
  await client.subscribe(chatUri(id));
  assert.equal(client.chat(id).turns.length, 1);
  assert.match(partText(client.chat(id).turns[0]!.responseParts), /Hello\./);
  const starts = () => fake.received().filter((entry) => Array.isArray(entry.args)) as { args: string[] }[];
  assert.equal(starts().length, 1);

  await prompt(client, id, "turn-2", "And again");
  await turnCount(client, id, 2);
  assert.equal(starts()[1]?.args[starts()[1]!.args.indexOf("--resume") + 1], id);
  await assert.rejects(client.client.request("disposeSession", { channel: sessionUri(id) } as never), /not deleted here/);
});

test("the list leaves out sessions of scripts but keeps those started in the window, also after a restart", async (t) => {
  const saved = (folder: string, entrypoint: string | undefined, text: string) => [
    { type: "user", uuid: "prompt-1", parentUuid: null, cwd: folder, timestamp: "2030-01-01T10:00:00.000Z", message: { role: "user", content: text }, ...entrypoint === undefined ? {} : { entrypoint } },
  ];
  const continued = randomUUID();
  const { client, fake, dataDirectory } = await start(t, { turns: [[assistant([{ type: "text", text: "Hello." }]), done]] }, (prepared) => {
    for (const [entrypoint, text] of [["cli", "Terminal"], ["claude-vscode", "Editor"], [undefined, "Old version"], ["sdk-cli", "Script"], ["sdk-ts", "Program"]] as const)
      prepared.store(randomUUID(), saved(prepared.folder, entrypoint, text));
    prepared.store(continued, [...saved(prepared.folder, "sdk-cli", "Continued"),
      { type: "user", uuid: "prompt-2", parentUuid: "prompt-1", cwd: prepared.folder, timestamp: "2030-01-01T11:00:00.000Z", entrypoint: "cli", message: { role: "user", content: "Go on" } }]);
  });
  const { items } = await client.client.request("listSessions", { channel: "ahp-root://" } as never) as { items: { title: string }[] };
  assert.deepEqual(items.map(({ title }) => title).sort(), ["Continued", "Editor", "Old version", "Terminal"]);

  const id = randomUUID();
  await client.createSession(id, fake.folder);
  await prompt(client, id, "turn-1", "Window");
  await turnCount(client, id, 1);
  fake.store(id, saved(fake.folder, "sdk-cli", "Window"));
  const restarted = await ClaudeBackend.start({ homeFolder: fake.folder, dataDirectory, environment: fake.environment });
  t.after(() => restarted.close());
  assert.deepEqual((await restarted.listSessions()).map(({ title }) => title).sort(), ["Continued", "Editor", "Old version", "Terminal", "Window"]);
});

test("cancelling ends the turn and keeps the session usable", async (t) => {
  const { client, fake } = await start(t, { turns: [
    [assistant([{ type: "text", text: "Working" }]), { waitForInterrupt: true }, { type: "result", terminal_reason: "aborted_streaming" }],
    [assistant([{ type: "text", text: "Next." }]), done],
  ] });
  const id = randomUUID();
  await client.createSession(id, fake.folder);
  await prompt(client, id, "turn-1", "Work");
  await until(() => partText(client.chat(id).activeTurn?.responseParts ?? []).includes("Working"), "the running turn");
  client.dispatch(chatUri(id), { type: "chat/turnCancelled", turnId: "turn-1" } as never);
  await turnCount(client, id, 1);
  assert.equal(client.chat(id).turns[0]?.state, "cancelled");
  await prompt(client, id, "turn-2", "Go on");
  await turnCount(client, id, 2);
  assert.equal(client.chat(id).turns[1]?.state, "complete");
});
