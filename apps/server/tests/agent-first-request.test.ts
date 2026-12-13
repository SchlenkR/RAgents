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

// Captured from the model transport at 53d572f90f7fc878f7acca196b9cfde10de1b75e; chat tools after the context_recall description of 2026-12-13.
const expected = {
  core: {
    chat: {
      system: "ae1d72905249c9fa022b25fb97bd7b4da8462ea0c8bcf967f50689710b7e06a7",
      tools: "a22b43fff9d103270f12dbc7e4d3ca9293fc674e28047a76fd2d7d72d11efe69",
    },
    worker: {
      system: "a3286d72c256800effff325d7aa3b7968ddcb2bc9c2c6e4f3cc168aea4f32d08",
      tools: "595095363778933ba7b2a674945e3f1caa642a6cb82da882de7999bbfcb4b14f",
    },
  },
  developer: {
    chat: {
      system: "bad922308480603e24d7915888e5654a61b5a290d8e3e566b490edcb8c673041",
      tools: "b45a985a51ecad5d3aa2fe582045366d81530ac06a67974bd961096da9cbbdc8",
    },
  },
  showcase: {
    chat: {
      system: "fe6b58a4cb76562616227814fd48e06c8de785f38cec2c422d9596ac9f4cb641",
      tools: "a22b43fff9d103270f12dbc7e4d3ca9293fc674e28047a76fd2d7d72d11efe69",
    },
  },
  "remote-check": {
    chat: {
      system: "aa3fd6b0866db0735959cf5b7a4fee6db5256047ca78c366266c910769f1c220",
      tools: "4a2a63449e7779b1aabb2782768801988e586a348b7cb2c1bb8fee07104843aa",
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
