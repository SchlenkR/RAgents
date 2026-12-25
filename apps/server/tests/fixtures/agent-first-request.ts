import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Engine } from "../../src/ragents/engine.ts";

const profile = process.argv[2]!;
const root = path.resolve(process.cwd(), "../..");
const directory = process.argv[3]!;
Object.assign(process.env, {
  DATA_DIR: directory,
  PRODUCT_PROFILE: profile,
  PRODUCT_PROFILE_FILE: path.join(root, profile === "remote-check" ? "scripts/remote-workspace" : "", `ragents.config.${profile}.ts`),
  OPENROUTER_API_KEY: "test-key",
  RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_ON_START: "off",
  REMOTE_CHECK_MODEL_URL: "https://relay.invalid",
  REMOTE_CHECK_MODEL_TOKEN: "test-relay",
});
for (const id of ["ALICE", "BOB", "ADMIN"]) {
  process.env[`REMOTE_CHECK_${id}_TOKEN`] = `test-profile-token-${id}`;
  process.env[`REMOTE_CHECK_${id}_PASSWORD`] = `test-password-${id}`;
}

type Completion = {
  model: string;
  messages: { role: string; content: unknown }[];
  tools?: { function: { name: string } }[];
};
const requests = new Map<string, { system: unknown; tools: unknown }>();
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === "https://relay.invalid/relay/v1/models") return Response.json({ data: [{ id: "script", object: "model", catalog: {
    reasoning: false, input: ["text"], contextWindow: 131072, maxTokens: 16384,
    compaction: { threshold: 100000, keepRecentTokens: 20000, summaryTokens: 8000 },
  } }] });
  assert.ok(request.url.endsWith("/chat/completions"), request.url);
  const body = await request.text();
  const call = JSON.parse(body) as Completion;
  const system = call.messages.find((message) => message.role === "system");
  const isWorker = call.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes("Read the file."));
  const actor = isWorker ? "worker" : "chat";
  const spawn = call.tools && actor === "chat" && !requests.has(actor) && profile === "core";
  if (system && call.tools && !requests.has(actor)) {
    assert.ok(body.includes(JSON.stringify(system)));
    assert.ok(body.includes(JSON.stringify(call.tools)));
    requests.set(actor, { system, tools: call.tools });
  }
  const delta = spawn ? { tool_calls: [{ index: 0, id: "spawn-worker", type: "function", function: { name: "agent_spawn",
    arguments: JSON.stringify({ name: "reader", description: "Reads a file", profile: "standard", tools: ["read"], instructions: "Read the requested file.", prompt: "Read the file." }) } }] }
    : { content: call.tools ? "Done." : "ABSTAIN" };
  const chunk = { id: "reply", object: "chat.completion.chunk", created: 1, model: call.model,
    choices: [{ index: 0, delta, finish_reason: spawn ? "tool_calls" : "stop" }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
};

const source = (name: string) => pathToFileURL(path.resolve("src", name)).href;
const { loadConfigFile } = await import(source("config-file.ts")) as typeof import("../../src/config-file.ts");
await loadConfigFile();
const { config } = await import(source("config.ts")) as typeof import("../../src/config.ts");
const { RunSessionProvider } = await import(source("provider.ts")) as typeof import("../../src/provider.ts");
const { loadPlugins } = await import(source("profile/plugin-discovery.ts")) as typeof import("../../src/profile/plugin-discovery.ts");
const { composeProfile } = await import(source("profile/compose.ts")) as typeof import("../../src/profile/compose.ts");
const loaded = await loadPlugins(config.plugins);
const provider = new RunSessionProvider((bridges) => composeProfile({
  product: { id: config.productId, title: config.productTitle }, pluginIds: config.plugins,
  modules: loaded.modules, web: loaded.web, executor: loaded.executor,
}, bridges), undefined);

try {
  await provider.init();
  const user = profile === "remote-check" ? { id: "alice", label: "Alice" } : undefined;
  await (await provider.get("first-request")).send("Inspect the files.", undefined, undefined, user);
  const engine = (provider as unknown as { engine: Engine }).engine;
  await engine.scheduler.waitForIdle();
  assert.ok(requests.has("chat"));
  if (profile === "core") assert.ok(requests.has("worker"));
  await writeFile(process.argv[4]!, JSON.stringify(Object.fromEntries(requests)));
} finally {
  await provider.shutdown();
}
