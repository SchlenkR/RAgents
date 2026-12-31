// Speaks the JSON lines of Claude Code and plays the turns of the scenario in FAKE_CLAUDE_SCENARIO.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const scenario = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCENARIO, "utf8"));
const record = (entry) => appendFileSync(process.env.FAKE_CLAUDE_RECORD, `${JSON.stringify(entry)}\n`);
const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const args = process.argv.slice(2);
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
record({ pid: process.pid, args, folder: process.cwd(), todoTools: process.env.CLAUDE_CODE_ENABLE_TODO_TOOLS });

if (scenario.start) {
  if (scenario.start.result) emit(scenario.start.result);
  process.stderr.write(scenario.start.stderr ?? "");
  process.exit(1);
}

let sessionId = option("--session-id") ?? option("--resume");
let interrupt = () => {};

// Every running Claude Code notes which session it has open.
const notes = `${process.env.CLAUDE_CONFIG_DIR}/sessions`;
mkdirSync(notes, { recursive: true });
const procStart = execFileSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8", env: { PATH: "/bin:/usr/bin", LC_ALL: "C", TZ: "UTC" } }).trim();
writeFileSync(`${notes}/${process.pid}.json`, JSON.stringify({ pid: process.pid, sessionId, procStart, entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT ?? "sdk-cli" }));
process.on("exit", () => rmSync(`${notes}/${process.pid}.json`, { force: true }));
const answered = new Map();

const refusals = scenario.refuse ?? {};
const responses = {
  initialize: {
    claude_code_version: "2.1.999",
    current_permission_mode: option("--permission-mode") ?? "default",
    models: [
      { value: "large", displayName: "Large", description: "For hard tasks", supportedEffortLevels: ["low", "high"] },
      { value: "small", displayName: "Small", description: "For quick tasks" },
    ],
    commands: [{ name: "compact", description: "Shorten the conversation" }],
    account: { email: "alice@example.com", organization: "Example Organization" },
  },
};

const answer = ({ request_id, request }) => {
  const error = refusals[request.subtype];
  emit({ type: "control_response", response: error
    ? { subtype: "error", request_id, error }
    : { subtype: "success", request_id, response: responses[request.subtype] ?? {} } });
  if (request.subtype === "interrupt") interrupt();
};

const until = (requestId) => new Promise((resolve) => answered.set(requestId, resolve));

const play = async (steps) => {
  for (const step of steps) {
    if (step.exit !== undefined) {
      process.stderr.write(step.stderr ?? "");
      process.exit(step.exit);
    }
    if (step.raw !== undefined) process.stdout.write(`${step.raw}\n`);
    else if (step.waitFor !== undefined) await until(step.waitFor);
    else if (step.waitForInterrupt) await new Promise((resolve) => { interrupt = resolve; });
    else {
      sessionId = step.type === "system" && step.session_id ? step.session_id : sessionId;
      emit({ session_id: sessionId, ...step });
      if (step.type === "control_request" && step.request.subtype === "can_use_tool" && !step.open) await until(step.request_id);
    }
  }
};

let turns = 0;
let queue = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  record(message);
  if (message.type === "control_request") answer(message);
  else if (message.type === "control_response") answered.get(message.response.request_id)?.();
  else {
    const steps = scenario.turns[turns];
    turns += 1;
    queue = queue.then(async () => {
      emit({ type: "system", subtype: "init", session_id: sessionId, model: "large", permissionMode: "default" });
      emit({ ...message, isReplay: true, timestamp: "2030-01-01T10:00:00.000Z" });
      await play(steps);
    });
  }
}).on("close", () => { if (!scenario.stubborn) process.exit(0); });

if (scenario.stubborn) {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}
