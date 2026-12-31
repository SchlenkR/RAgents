import assert from "node:assert/strict";
import test from "node:test";
import { Switchboard } from "../src/relay/switchboard.ts";

type Json = Record<string, unknown>;

const board = () => {
  const claude: Json[] = [];
  const editor: Json[] = [];
  let ready = 0;
  const into = (list: Json[]) => (line: string) => { list.push(JSON.parse(line) as Json); };
  const switchboard = new Switchboard({ claude: into(claude), editor: into(editor), onReady: () => { ready += 1; } });
  const join = () => {
    const received: Json[] = [];
    const { receive, leave } = switchboard.join(into(received));
    return { received, leave, send: (message: Json) => receive(JSON.stringify(message)) };
  };
  return { claude, editor, join, isReady: () => ready, fromEditor: (message: Json) => switchboard.fromEditor(JSON.stringify(message)), fromClaude: (message: Json) => switchboard.fromClaude(JSON.stringify(message)) };
};

const user = (uuid: string, content: unknown = uuid): Json => ({ type: "user", uuid, message: { role: "user", content } });
const init: Json = { type: "system", subtype: "init", permissionMode: "default" };
const result: Json = { type: "result", subtype: "success" };
const request = (id: string, subtype: string): Json => ({ type: "control_request", request_id: id, request: { subtype } });
const response = (id: string, content: Json): Json => ({ type: "control_response", response: { subtype: "success", request_id: id, response: content } });

test("the first response makes the session ready and is passed on without the account", () => {
  const { fromEditor, fromClaude, isReady, editor, join } = board();
  fromEditor(request("first", "initialize"));
  assert.equal(isReady(), 0);
  const models = [{ value: "large" }];
  fromClaude(response("first", { claude_code_version: "2.1.999", current_permission_mode: "default", models, commands: [], account: { email: "alice@example.com" } }));
  assert.equal(isReady(), 1);
  assert.match(JSON.stringify(editor), /alice@example\.com/);
  fromClaude({ type: "system", subtype: "status", permissionMode: "plan" });
  assert.deepEqual(join().received[0]?.capabilities, { claude_code_version: "2.1.999", current_permission_mode: "plan", models, commands: [] });
});

test("a newcomer gets the newest turn and a message that Claude Code has not confirmed yet", () => {
  const { fromEditor, fromClaude, join } = board();
  fromEditor(user("one"));
  fromClaude(init);
  fromClaude({ ...user("one"), isReplay: true });
  fromClaude({ type: "stream_event", event: {} });
  fromClaude({ type: "user", uuid: "picture", message: { content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] } });
  fromClaude(result);
  const first = join();
  assert.deepEqual((first.received[0]?.turn as Json[]).map(({ type, uuid }) => uuid ?? type), ["system", "one", "picture", "result"]);
  assert.ok(!JSON.stringify(first.received[0]).includes("AAAA"));

  fromEditor(user("two"));
  fromEditor(user("three"));
  assert.deepEqual(first.received.slice(1), [{ ...user("two"), isReplay: true }]);
  fromClaude(init);
  assert.deepEqual((join().received[0]?.turn as Json[]).map(({ type, uuid }) => uuid ?? type), ["system", "two"]);
  fromClaude({ ...user("two"), isReplay: true });
  assert.deepEqual((join().received[0]?.turn as Json[]).map(({ type, uuid }) => uuid ?? type), ["system", "two"]);
});

test("only the first answer to a request counts, and everybody hears of it", () => {
  const { fromEditor, fromClaude, claude, editor, join } = board();
  const [left, right] = [join(), join()];
  fromClaude(request("ask-1", "can_use_tool"));
  fromClaude(request("tools", "mcp_message"));
  assert.deepEqual([left.received.length, (join().received[0]?.requests as Json[]).length], [2, 1]);
  left.send(response("tools", {}));
  left.send(response("ask-1", { behavior: "allow" }));
  right.send(response("ask-1", { behavior: "deny" }));
  fromEditor(response("ask-1", { behavior: "deny" }));
  assert.deepEqual(claude, [response("ask-1", { behavior: "allow" })]);
  assert.deepEqual(editor.at(-1), { type: "control_cancel_request", request_id: "ask-1" });
  assert.deepEqual(right.received.at(-1), { type: "relay_answered", request_id: "ask-1", response: { behavior: "allow" } });
  assert.equal(left.received.length, 2);
});

test("others can interrupt and choose model and mode, nothing else, and get only their own responses", () => {
  const { fromClaude, claude, editor, join } = board();
  const [left, right] = [join(), join()];
  left.send(request("request-1", "interrupt"));
  right.send(request("request-1", "initialize"));
  assert.deepEqual([claude.length, (right.received[1]?.response as Json).subtype], [1, "error"]);
  const id = claude[0]!.request_id as string;
  fromClaude(response(id, { done: true }));
  assert.deepEqual([left.received[1], editor, right.received.length], [response("request-1", { done: true }), [], 2]);
  left.leave();
  fromClaude(response(id, {}));
  fromClaude(result);
  assert.deepEqual([left.received.length, right.received.at(-1), editor], [2, result, [result]]);
});
