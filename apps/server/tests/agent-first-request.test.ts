import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { ripgrepAvailable, shellPlatformText } from "@ragents/workspace-executor";

const root = path.resolve(import.meta.dirname, "../../..");
const fixture = path.join(import.meta.dirname, "fixtures/agent-first-request.ts");
const sha256 = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

// Captured from the model transport at 53d572f9 with chat tools updated for ragents_hosts, the ask_user header change browser_navigate visible and the browser windows, prompts for the access levels.
const expected = {
  core: {
    chat: {
      system: "d2b17b2c1c20b7047a9316426f306bc00326d3662c4baa91015b153477bc9e13",
      tools: "342d723bacc21ee4ccd0cab57d148c95706d2cfad8293b8969510a722255d97e",
    },
    worker: {
      system: "85f5f2a9989d226c5543e0c012377c4a43abaf65022e82320418e8b33a53878a",
      tools: "595095363778933ba7b2a674945e3f1caa642a6cb82da882de7999bbfcb4b14f",
    },
  },
  developer: {
    chat: {
      system: "8d8c7a39f75d31d9fe53f86a02a98e6360d764a49de6c9ebacd4ede6e6587be9",
      tools: "49ad93f09cd021a2f1bdded15eae7e747ffd2d9472e735fa69cfa79fb77cf030",
    },
  },
  showcase: {
    chat: {
      system: "4b2b68ddd523a06500e921f22b06edcb997329fbe5ef52d3173402ec07ab36c8",
      tools: "342d723bacc21ee4ccd0cab57d148c95706d2cfad8293b8969510a722255d97e",
    },
  },
  "remote-check": {
    chat: {
      system: "315cbfd2b58e35b9f4390998b1374f00fe675747e44050cb9c9c0caa7ef4575d",
      tools: "6df99884346e8793a76bffd2eafed35601a7eff4a814908b8f9f1c04efdb3e08",
    },
  },
};

type Prefix = { system: { role: string; content: { type: string; text: string }[] }; tools: unknown[] };

for (const [profile, actors] of Object.entries(expected)) {
  test(`${profile} preserves the system message and tools of the first model request`, async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "ragents-first-request-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const data = path.join(directory, "data");
    const result = path.join(directory, "request.json");
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TMPDIR: tmpdir(), TEMP: tmpdir(),
      HOME: directory, USERPROFILE: directory,
    };
    const capture = async (checkout: string) => {
      await promisify(execFile)(process.execPath, ["--import", "tsx", fixture, profile, data, result], {
        cwd: path.join(checkout, "apps/server"), env, timeout: 60_000,
      });
      return readFile(result, "utf8");
    };
    const actual = await capture(root);
    const previous = process.env.RAGENTS_PREVIOUS_CHECKOUT;
    if (previous) {
      await rm(data, { recursive: true });
      const original = await capture(previous);
      assert.ok(Buffer.from(actual).equals(Buffer.from(original)), `${profile} changed the captured request bytes`);
    }
    const workspace = path.join(data, "sessions", "first-request", "plugins", "ragents.workspace", "workspace");
    const shell = shellPlatformText(process.platform, { ripgrep: ripgrepAvailable(undefined, env) });
    const hashes = Object.fromEntries(Object.entries(JSON.parse(actual) as Record<string, Prefix>).map(([actor, { system, tools }]) => {
      const content = system.content.map((part) => ({ ...part, text: part.text.replace(workspace, "{workspace}").replace(shell, "{shell}") }));
      return [actor, { system: sha256(JSON.stringify({ ...system, content })), tools: sha256(JSON.stringify(tools)) }];
    }));
    assert.deepEqual(hashes, actors);
  });
}
