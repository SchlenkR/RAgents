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

// Captured from the model transport at 53d572f9 with chat tools updated for ragents_hosts and the ask_user header change.
const expected = {
  core: {
    chat: {
      system: "ae1d72905249c9fa022b25fb97bd7b4da8462ea0c8bcf967f50689710b7e06a7",
      tools: "666453e48b879fc3e589ceaa43d678088c4db606f9a4287ebfdaf51049dc858d",
    },
    worker: {
      system: "a3286d72c256800effff325d7aa3b7968ddcb2bc9c2c6e4f3cc168aea4f32d08",
      tools: "595095363778933ba7b2a674945e3f1caa642a6cb82da882de7999bbfcb4b14f",
    },
  },
  developer: {
    chat: {
      system: "bad922308480603e24d7915888e5654a61b5a290d8e3e566b490edcb8c673041",
      tools: "bbf1a221cff5c507896fe5c9e33d240e826c529092f1e97c8ef303a755469ddd",
    },
  },
  showcase: {
    chat: {
      system: "fe6b58a4cb76562616227814fd48e06c8de785f38cec2c422d9596ac9f4cb641",
      tools: "666453e48b879fc3e589ceaa43d678088c4db606f9a4287ebfdaf51049dc858d",
    },
  },
  "remote-check": {
    chat: {
      system: "aa3fd6b0866db0735959cf5b7a4fee6db5256047ca78c366266c910769f1c220",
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
