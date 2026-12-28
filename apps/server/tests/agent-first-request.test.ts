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

// Captured from the model transport at 53d572f9 with chat tools updated for ragents_hosts, the ask_user header change browser_navigate visible, the browser windows and operating a page by sight, prompts for the access levels.
const expected = {
  core: {
    chat: {
      system: "e22151be5d8e2e4aafeba837beaa9e3446f471fe9fda2aa5cef2e57e2b537172",
      tools: "91f5de3c12499fdb0c6a58093e4e1a61b6b25736f6b0ae2841461354dca608e2",
    },
    worker: {
      system: "85f5f2a9989d226c5543e0c012377c4a43abaf65022e82320418e8b33a53878a",
      tools: "595095363778933ba7b2a674945e3f1caa642a6cb82da882de7999bbfcb4b14f",
    },
  },
  developer: {
    chat: {
      system: "0112b79d19350ec376f57d31dfceaa0f4171c52adabe030b2a933f54d41ffd4f",
      tools: "5f532038dd569824229fb010780348928a023715cb8a42eb32cd1fdde83d98ff",
    },
  },
  showcase: {
    chat: {
      system: "1b7161e44666921a9f99ec21efe2f3ee55a86c90eec64fb67906616e394824f2",
      tools: "91f5de3c12499fdb0c6a58093e4e1a61b6b25736f6b0ae2841461354dca608e2",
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
