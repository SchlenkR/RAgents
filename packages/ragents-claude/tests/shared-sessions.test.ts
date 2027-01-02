import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { chatUri, sessionUri, until, type TestClient } from "../../ragents-ahp/tests/client.ts";
import { endHolder, sessionHolders } from "../src/index.ts";
import { assistant, done, permissionRequest, toolResult, toolUse, type Fake } from "./setup.ts";
import { partText, prompt, start, turnCount } from "./window.ts";

type Json = Record<string, unknown>;

const STREAM = ["--input-format", "stream-json", "--output-format", "stream-json"];
const hello = (text: string) => [assistant([{ type: "text", text }]), done];

const saved = (fake: Fake, ...texts: readonly string[]) => texts.flatMap((text, index): Json[] => [
  { type: "user", uuid: `prompt-${index}`, parentUuid: index ? `answer-${index - 1}` : null, cwd: fake.folder, entrypoint: "cli", timestamp: `2020-01-01T10:0${index}:00.000Z`, message: { role: "user", content: text } },
  { type: "assistant", uuid: `answer-${index}`, parentUuid: `prompt-${index}`, cwd: fake.folder, timestamp: `2020-01-01T10:0${index}:05.000Z`, message: { id: `m${index}`, role: "assistant", content: [{ type: "text", text: `Answer to ${text}` }], stop_reason: "end_turn" } },
]);

/** A Claude Code outside of the window, started as an editor or a terminal does. */
const startElsewhere = async (t: TestContext, fake: Fake, command: readonly string[], entrypoint: string) => {
  const [file, ...args] = command;
  const child = spawn(file!, args, { cwd: fake.folder, env: { ...fake.environment, CLAUDE_CODE_ENTRYPOINT: entrypoint }, stdio: "pipe" });
  t.after(() => child.kill());
  const messages: Json[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => messages.push(JSON.parse(line) as Json));
  const send = (message: Json): void => { child.stdin.write(`${JSON.stringify(message)}\n`); };
  const errors: string[] = [];
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => errors.push(chunk));
  const ended = once(child, "exit") as Promise<[number | null, string | null]>;
  send({ type: "control_request", request_id: "start", request: { subtype: "initialize" } });
  return {
    child, messages, send, ended, errors,
    prompt: (text: string) => send({ type: "user", uuid: randomUUID(), message: { role: "user", content: text } }),
    ready: () => until(() => messages.some(({ type }) => type === "control_response"), "the first response"),
    close: async () => { child.stdin.end(); await ended; },
  };
};

const texts = (client: TestClient, id: string) => client.chat(id).turns.map((turn) => [turn.message.text, partText(turn.responseParts)]);
const activeTool = (client: TestClient, id: string, status: string) => () => client.chat(id).activeTurn?.responseParts.some((part) => part.kind === "toolCall" && part.toolCall.status === status);

const openQuestion = (client: TestClient, id: string) => client.chat(id).activeTurn?.responseParts.flatMap((part) => part.kind === "inputRequest" && part.response === undefined ? [part.request] : []).at(-1);

/** Waits for the question whether to take over and returns what it asks and how to answer it. */
const takeoverQuestion = async (client: TestClient, id: string, text: RegExp) => {
  await until(() => text.test(JSON.stringify(openQuestion(client, id))), `the question ${text}`);
  const { id: requestId } = openQuestion(client, id)!;
  return (choice: string) => client.send(chatUri(id), { type: "chat/inputCompleted", requestId, response: "accept",
    answers: { "question-1": { state: "submitted", value: { kind: "selected", value: choice } } } });
};

const noteStatus = (fake: Fake, pid: number, status: string): void => {
  const file = path.join(fake.environment.CLAUDE_CONFIG_DIR, "sessions", `${pid}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")) as Json, status }));
};

test("a session that is open in a terminal can be read, and is taken over only when the user agrees", async (t) => {
  const id = randomUUID();
  const { client, fake } = await start(t, { turns: [hello("From the window.")] }, (prepared) => prepared.store(id, saved(prepared, "First")));
  const terminal = await startElsewhere(t, fake, [fake.program, "--resume", id], "cli");
  await terminal.ready();
  await client.subscribe(chatUri(id));
  assert.deepEqual(texts(client, id), [["First", "Answer to First"]]);
  const before = fake.starts().length;

  await prompt(client, id, "turn-declined", "Do it here");
  const decline = await takeoverQuestion(client, id, new RegExp(`open in a terminal, process ${terminal.child.pid}`));
  assert.equal(await client.send(chatUri(id), { type: "chat/pendingMessageSet", kind: "steering", id: "more", message: { text: "More", origin: { kind: "user" } } }), undefined);
  await until(() => JSON.stringify(client.chat(id).activeTurn?.responseParts).includes("First answer whether to take over"), "the refusal of a second message");
  assert.equal(await decline("Do not send"), undefined);
  await turnCount(client, id, 2);
  assert.equal(client.chat(id).turns[1]!.state, "cancelled");
  assert.match(partText(client.chat(id).turns[1]!.responseParts), /The message was not sent\./);
  assert.deepEqual([fake.starts().length, terminal.child.exitCode, terminal.child.signalCode], [before, null, null]);

  fake.store(id, saved(fake, "First", "In the terminal"));
  await prompt(client, id, "turn-3", "And now here");
  const agree = await takeoverQuestion(client, id, /Taking over ends Claude Code there/);
  assert.equal(await agree("Take over"), undefined);
  assert.deepEqual(await terminal.ended, [null, "SIGTERM"]);
  await until(() => texts(client, id).at(-1)?.[1]?.includes("From the window."), "the answer");
  assert.deepEqual(texts(client, id).map(([text]) => text), ["First", "In the terminal", "And now here"]);
  assert.equal(client.chat(id).turns.at(-1)!.state, "complete");
  assert.equal(fake.starts().length, before + 1);
  assert.equal(fake.starts().at(-1)![fake.starts().at(-1)!.indexOf("--resume") + 1], id);
});

test("a turn that starts in the terminal after the question is not cut off without asking again", async (t) => {
  const id = randomUUID();
  const { client, fake } = await start(t, { turns: [hello("From the window.")] }, (prepared) => prepared.store(id, saved(prepared, "First")));
  const terminal = await startElsewhere(t, fake, [fake.program, "--resume", id], "cli");
  await terminal.ready();
  await prompt(client, id, "turn-2", "Here");
  const agree = await takeoverQuestion(client, id, /Taking over ends Claude Code there/);
  noteStatus(fake, terminal.child.pid!, "busy");
  await agree("Take over");
  await takeoverQuestion(client, id, /cuts off its current turn/);
  assert.equal(await client.send(chatUri(id), { type: "chat/turnCancelled", turnId: "turn-2" }), undefined);
  await turnCount(client, id, 2);
  assert.deepEqual([client.chat(id).turns[1]!.state, terminal.child.signalCode], ["cancelled", null]);

  await prompt(client, id, "turn-3", "Here again");
  const continueHere = await takeoverQuestion(client, id, /cuts off its current turn/);
  await terminal.close();
  await continueHere("Take over");
  await until(() => client.chat(id).turns.at(-1)?.state === "complete", "the answer");
  assert.match(texts(client, id).at(-1)![1]!, /From the window\./);
});

test("other programs that have the session open are not ended, and one that ignores the request is not forced", async (t) => {
  const id = randomUUID();
  const { client, fake } = await start(t, { turns: [], stubborn: true }, (prepared) => prepared.store(id, saved(prepared, "First")));
  const editor = await startElsewhere(t, fake, [fake.program, "--resume", id], "claude-vscode");
  t.after(() => editor.child.kill("SIGKILL"));
  await editor.ready();
  await prompt(client, id, "turn-refused", "Do it here");
  await turnCount(client, id, 2);
  assert.equal(client.chat(id).turns[1]!.state, "error");
  assert.match(JSON.stringify(client.chat(id).turns[1]!.responseParts), new RegExp(`process ${editor.child.pid}, so the message was not sent`));
  assert.equal(await endHolder(id, editor.child.pid!, 300, fake.environment), false);
  assert.deepEqual((await sessionHolders(id, fake.environment)).map(({ pid }) => pid), [editor.child.pid]);
  assert.equal(await endHolder(randomUUID(), editor.child.pid!, 300, fake.environment), true);
});

test("notes of processes that no longer run do not block a session", async (t) => {
  const id = randomUUID();
  const { client, fake } = await start(t, { turns: [hello("Again.")] }, (prepared) => {
    prepared.store(id, saved(prepared, "First"));
    const notes = path.join(prepared.environment.CLAUDE_CONFIG_DIR, "sessions");
    mkdirSync(notes, { recursive: true });
    const gone = spawnSync(process.execPath, ["--version"]).pid;
    for (const [pid, procStart] of [[gone, "Thu Jan  1 10:00:00 2026"], [process.pid, "Thu Jan  1 10:00:00 2026"]] as const)
      writeFileSync(path.join(notes, `${pid}.json`), JSON.stringify({ pid, sessionId: id, procStart, entrypoint: "cli" }));
  });
  assert.deepEqual(await sessionHolders(id, fake.environment), []);
  await prompt(client, id, "turn-2", "Again");
  await turnCount(client, id, 2);
  assert.equal(client.chat(id).turns[1]?.state, "complete");
});

test("an editor and the window work in one Claude Code: messages, approvals and the end reach both", async (t) => {
  const id = randomUUID();
  const command = { command: "make report" };
  const asking = (number: number) => [
    toolUse(`tool-${number}`, "Bash", command), permissionRequest(`ask-${number}`, `tool-${number}`, "Bash", command), toolResult(`tool-${number}`, "Done"),
    assistant([{ type: "text", text: `Report ${number}.` }], { uuid: `report-${number}`, message: { id: `report-${number}`, role: "assistant", content: [{ type: "text", text: `Report ${number}.` }] } }), done,
  ];
  const { client, fake, backend } = await start(t, { turns: [asking(1), asking(2), [{ type: "system", subtype: "status", permissionMode: "bypassPermissions" }, { waitForInterrupt: true }, { type: "result", terminal_reason: "aborted_streaming" }], hello("Last.")] },
    (prepared) => prepared.store(id, saved(prepared, "First")));
  const editor = await startElsewhere(t, fake, [backend.launcher!, fake.program, ...STREAM, "--resume", id], "claude-vscode");
  await editor.ready();
  editor.prompt("From the editor");
  await until(() => editor.messages.some(({ type }) => type === "control_request"), "the question in the editor");
  const starts = fake.starts().length;

  await client.subscribe(chatUri(id));
  await until(activeTool(client, id, "pending-confirmation"), "the running turn with its question");
  assert.deepEqual([texts(client, id), client.chat(id).activeTurn?.message.text], [[["First", "Answer to First"]], "From the editor"]);
  client.dispatch(chatUri(id), { type: "chat/toolCallConfirmed", turnId: client.chat(id).activeTurn!.id, toolCallId: "tool-1", approved: true, confirmed: "user-action", selectedOptionId: "once" } as never);
  await turnCount(client, id, 2);
  assert.match(texts(client, id)[1]![1]!, /Report 1\./);
  assert.ok(editor.messages.some(({ type, request_id }) => type === "control_cancel_request" && request_id === "ask-1"));
  editor.send({ type: "control_response", response: { subtype: "success", request_id: "ask-1", response: { behavior: "deny", message: "Too late" } } });

  await prompt(client, id, "turn-window", "From the window");
  await until(() => editor.messages.some((message) => message.isReplay === true && (message.message as Json).content === "From the window"), "the message in the editor");
  await until(activeTool(client, id, "pending-confirmation"), "the second question");
  editor.send({ type: "control_response", response: { subtype: "success", request_id: "ask-2", response: { behavior: "allow", updatedInput: command } } });
  await turnCount(client, id, 3);
  assert.deepEqual([client.chat(id).turns[2]?.id, client.chat(id).turns[2]?.state], ["turn-window", "complete"]);
  assert.deepEqual(fake.received().filter(({ type }) => type === "control_response").map(({ response }) => (response as { request_id: string; response: Json }).response.behavior), ["allow", "allow"]);

  editor.prompt("A long one");
  await until(() => client.chat(id).activeTurn?.message.text === "A long one", "the long turn");
  client.dispatch(chatUri(id), { type: "chat/turnCancelled", turnId: client.chat(id).activeTurn!.id } as never);
  await turnCount(client, id, 4);
  assert.equal(client.chat(id).turns[3]?.state, "cancelled");
  await client.subscribe(sessionUri(id));
  assert.ok(Object.values(client.session(id).config!.values).includes("bypassPermissions"));
  assert.equal(fake.starts().length, starts);

  await editor.close();
  assert.deepEqual(await sessionHolders(id, fake.environment), []);
  await prompt(client, id, "turn-alone", "Without the editor");
  await until(() => client.chat(id).activeTurn?.id === "turn-alone" && activeTool(client, id, "pending-confirmation")(), "the turn of an own Claude Code");
  assert.equal(fake.starts().length, starts + 1);
  assert.ok(!fake.starts().at(-1)!.includes("bypassPermissions"));
});

test("an editor takes over an idle session of the window, which then follows it; a turn at work is not interrupted", async (t) => {
  const id = randomUUID();
  const { client, fake, backend } = await start(t, { turns: [hello("One."), [{ waitForInterrupt: true }, { type: "result", terminal_reason: "aborted_streaming" }]] },
    (prepared) => prepared.store(id, saved(prepared, "First")));
  const open = () => startElsewhere(t, fake, [backend.launcher!, fake.program, ...STREAM, "--resume", id], "claude-vscode");
  await prompt(client, id, "turn-1", "Begin");
  await turnCount(client, id, 2);
  await prompt(client, id, "turn-2", "Work");
  await until(() => client.chat(id).activeTurn, "the running turn");
  const refused = await open();
  assert.deepEqual(await refused.ended, [1, null]);
  assert.match(refused.errors.join(""), /at work in the Agents window/);
  client.dispatch(chatUri(id), { type: "chat/turnCancelled", turnId: "turn-2" } as never);
  await turnCount(client, id, 3);

  const editor = await open();
  await editor.ready();
  const [holder, ...others] = await sessionHolders(id, fake.environment);
  assert.deepEqual([holder?.entrypoint, others], ["claude-vscode", []]);
  editor.prompt("Continued in the editor");
  await until(() => texts(client, id).some(([text]) => text === "Continued in the editor"), "the editor's turn in the window");
  assert.deepEqual(texts(client, id).at(-1), ["Continued in the editor", "One."]);

  process.kill(holder!.pid, "SIGSTOP");
  const count = client.chat(id).turns.length;
  await prompt(client, id, "turn-lost", "Just as the editor closes");
  await until(() => client.chat(id).activeTurn?.id === "turn-lost", "the sent message");
  process.kill(holder!.pid, "SIGKILL");
  await turnCount(client, id, count + 1);
  assert.equal(client.chat(id).turns.at(-1)?.state, "error");
  assert.match(JSON.stringify(client.chat(id).turns.at(-1)), /Send it again to continue here/);
});

test("the relay passes on everything else unchanged, and without it Claude Code starts alone", async (t) => {
  const { fake, backend } = await start(t);
  const failing = path.join(path.dirname(fake.program), "other");
  writeFileSync(failing, "#!/bin/sh\necho \"$1\"\ncat\nexit 7\n", { mode: 0o755 });
  const direct = spawnSync(backend.launcher!, [failing, "--version"], { input: "typed", encoding: "utf8" });
  assert.deepEqual([direct.status, direct.stdout, direct.stderr], [7, "--version\ntyped", ""]);

  const line = JSON.stringify({ type: "user", message: { content: "Line separators \u2028 and umlauts äöü" } });
  const echo = spawnSync(backend.launcher!, [failing, ...STREAM], { input: `${line}\n${line}`, encoding: "utf8" });
  assert.deepEqual([echo.status, echo.stdout], [7, `--input-format\n${line}\n${line}\n`]);

  writeFileSync(backend.launcher!, readFileSync(backend.launcher!, "utf8").replaceAll("relay/main.ts", "relay/gone.ts"));
  const alone = spawnSync(backend.launcher!, [failing, "--version"], { input: "typed", encoding: "utf8" });
  assert.deepEqual([alone.status, alone.stdout], [7, "--version\ntyped"]);
  assert.match(alone.stderr, /relay of ragents-claude is missing/);
});
