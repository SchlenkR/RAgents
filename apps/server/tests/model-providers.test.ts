import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ModelRuntime } from "@ragents/agent";
import { getSupportedThinkingLevels } from "@ragents/ai";
import { Type } from "typebox";
import { ALIAS_PROVIDER, aliasCatalog, parseModelAliases } from "../src/plugin-support/model-aliases.ts";
import { aliasCompletionModel } from "../src/plugin-support/model-completion.ts";
import { configuredModelProviders, modelProviderRegistration, parseModelProviders } from "../src/plugin-support/model-providers.ts";
import type { ModelAlias } from "../src/plugin-support/model-aliases.ts";
import { catalogEntryOf, resolveAliases } from "../../../plugins/ragents.model-relay/server/relay.ts";
import { modelRelayConfig } from "../../../plugins/ragents.model-relay/server/config.ts";

const environment = { EXAMPLE_API_KEY: "example-key" };
const exampleModel = { id: "example-model", contextWindow: 131_072, maxTokens: 16_384, reasoning: true, input: ["text"], thinkingLevelMap: { xhigh: "xhigh" } };
const provider = (extra: Record<string, unknown> = {}) => ({
  id: "local", baseUrl: "http://localhost:8000/v1", apiKey: { kind: "environment", name: "EXAMPLE_API_KEY" },
  compat: { thinkingFormat: "qwen-chat-template" }, models: [exampleModel], ...extra,
});
const alias = { alias: "local-model", model: "local/example-model", thinking: "medium",
  thinkingLevels: { off: "off", low: "low", medium: "medium", xhigh: "xhigh" },
  compaction: { threshold: 100_000, keepRecentTokens: 16_000, summaryTokens: 8_000 } };
const mistralModel = { id: "zai-glm-5-3", contextWindow: 1_048_576, maxTokens: 131_072, reasoning: true, input: ["text"],
  thinkingLevelMap: { minimal: null, medium: null, low: "low", high: "high", max: "max" }, cost: { input: 1.4, cacheRead: 0.14, output: 4.4 } };
const mistralProvider = (extra: Record<string, unknown> = {}) => ({
  id: "example-mistral", sdk: "mistral", apiKey: { kind: "environment", name: "EXAMPLE_API_KEY" }, models: [mistralModel], ...extra,
});
const mistralAlias = { alias: "team-mistral", model: "example-mistral/zai-glm-5-3", thinking: "low",
  thinkingLevels: { off: "low", low: "low", high: "high", max: "max" },
  compaction: { threshold: 400_000, keepRecentTokens: 32_000, summaryTokens: 16_000 } };

const withProfile = (t: TestContext, providers: unknown[] = [provider()], aliases: unknown[] = [alias]): void => {
  const previous = { RAGENTS__HOST__MODEL_PROVIDERS: process.env.RAGENTS__HOST__MODEL_PROVIDERS, RAGENTS__HOST__MODEL_ALIASES: process.env.RAGENTS__HOST__MODEL_ALIASES, EXAMPLE_API_KEY: process.env.EXAMPLE_API_KEY };
  process.env.RAGENTS__HOST__MODEL_PROVIDERS = JSON.stringify(providers);
  process.env.RAGENTS__HOST__MODEL_ALIASES = JSON.stringify(aliases);
  process.env.EXAMPLE_API_KEY = environment.EXAMPLE_API_KEY;
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
};

const runtimeOf = (aliases: readonly ModelAlias[] = parseModelAliases([alias])): ModelRuntime => {
  const runtime = ModelRuntime.create();
  for (const registration of configuredModelProviders().map(modelProviderRegistration)) runtime.registerProvider(registration.id, registration.config);
  runtime.registerAliases(ALIAS_PROVIDER, aliases);
  return runtime;
};

test("per-model reasoning replay survives provider registration and the relay catalog", (t) => {
  withProfile(t, [provider({ models: [{ ...exampleModel, reasoningReplay: "current-turn" }] })]);
  const models = runtimeOf();
  assert.equal(models.getModel("local", "example-model")!.reasoningReplay, "current-turn");
  assert.equal(models.getModel(ALIAS_PROVIDER, "local-model")!.reasoningReplay, "current-turn");
  const configured = resolveAliases(modelRelayConfig.aliases(), modelRelayConfig.upstreams())[0]!;
  assert.equal(catalogEntryOf(configured).catalog.reasoningReplay, "current-turn");
  assert.throws(() => parseModelProviders([provider({ models: [{ ...exampleModel, reasoningReplay: "none" }] })], environment), /models\[0\]\.reasoningReplay must be "all" or "current-turn"/);
});

test("warmPromptCache marks a model and its aliases for the prompt cache warm-up", (t) => {
  withProfile(t, [provider({ models: [{ ...exampleModel, warmPromptCache: true }] })]);
  const models = runtimeOf();
  assert.equal(models.getModel("local", "example-model")!.warmPromptCache, true);
  assert.equal(models.getModel(ALIAS_PROVIDER, "local-model")!.warmPromptCache, true);
  assert.equal(parseModelProviders([provider({ models: [{ ...exampleModel, warmPromptCache: false }] })], environment)[0]!.models[0]!.warmPromptCache, undefined);
  assert.throws(() => parseModelProviders([provider({ models: [{ ...exampleModel, warmPromptCache: "yes" }] })], environment), /models\[0\]\.warmPromptCache must be true or false/);
});

test("MODEL_PROVIDERS accepts OpenAI-compatible servers only with an env key and complete model data", () => {
  const parse = (entry: unknown) => parseModelProviders([entry], environment);
  assert.throws(() => parseModelProviders("x", environment), /MODEL_PROVIDERS must be a list of providers/);
  assert.throws(() => parse(provider({ headers: {} })), /MODEL_PROVIDERS\[0\]\.headers is not supported/);
  assert.throws(() => parse(provider({ id: "Local" })), /\.id needs 1 to 64 lowercase letters/);
  assert.equal(parse(provider({ id: "openrouter" }))[0]!.id, "openrouter");
  assert.throws(() => parse(provider({ id: "alias" })), /alias is reserved for the host/);
  assert.throws(() => parse(provider({ id: "relay" })), /relay is reserved for the host/);
  assert.throws(() => parse(provider({ baseUrl: "http://localhost:8000/v1/" })), /baseUrl needs an http or https address without a trailing slash/);
  assert.throws(() => parse(provider({ apiKey: "plain-key" })), /apiKey must be env\("NAME"\); a key never appears in plain text/);
  assert.throws(() => parse(provider({ apiKey: { kind: "environment", name: "UNSET_EXAMPLE_KEY" } })), /env\("UNSET_EXAMPLE_KEY"\) to an environment variable that is not set/);
  assert.throws(() => parse(provider({ compat: { thinkingFormat: "chat-template" } })), /thinkingFormat "chat-template" is not supported; supported are qwen-chat-template/);
  assert.throws(() => parse(provider({ compat: { supportsStore: true } })), /compat\.supportsStore is not supported/);
  assert.deepEqual(parse(provider({ compat: { openRouterRouting: { zdr: true } } }))[0]!.models[0]!.compat, { openRouterRouting: { zdr: true } });
  assert.throws(() => parse(provider({ compat: { openRouterRouting: { zdr: "yes" } } })), /compat\.openRouterRouting\.zdr must be true or false/);
  assert.throws(() => parse(provider({ compat: { openRouterRouting: { zdr: true, sort: "price" } } })), /compat\.openRouterRouting\.sort is not supported; allowed are zdr/);
  assert.throws(() => parse(provider({ sdk: "openai-compatible", compat: { openRouterRouting: { zdr: true } } })), /compat\.openRouterRouting applies only without sdk/);
  assert.throws(() => parse(provider({ models: [] })), /models needs at least one model/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, contextWindow: 0 }] })), /models\[0\]\.contextWindow must be a positive integer/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, maxTokens: 200_000 }] })), /maxTokens \(200000\) exceeds the contextWindow \(131072\)/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, input: ["image"] }] })), /input needs "text"/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, reasoning: false }] })), /thinkingLevelMap needs reasoning: true/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, thinkingLevelMap: { extreme: "x" } }] })), /thinkingLevelMap\.extreme is not a thinking level/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: 1 }] })), /models\[0\]\.cost must be an object with input, output/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: { input: -1, output: 1 } }] })), /cost\.input must be a non-negative number of USD per million tokens/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: { input: 1 } }] })), /cost\.output must be a non-negative number/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: { input: "1", output: 1 } }] })), /cost\.input must be a non-negative number/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: { input: 1, output: 1, cacheRead: -0.1 } }] })), /cost\.cacheRead must be a non-negative number/);
  assert.throws(() => parse(provider({ models: [{ ...exampleModel, cost: { input: 1, output: 1, tiers: [] } }] })), /cost\.tiers is not supported/);
  assert.throws(() => parse(provider({ models: [exampleModel, exampleModel] })), /names the model example-model more than once/);
  assert.throws(() => parseModelProviders([provider(), provider()], environment), /names the provider local more than once/);
  const [parsed] = parse(provider());
  assert.equal(parsed!.apiKey, "example-key");
  assert.deepEqual(parsed!.models[0], {
    id: "example-model", name: "example-model", api: "openai-completions", provider: "local", baseUrl: "http://localhost:8000/v1",
    reasoning: true, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 131_072, maxTokens: 16_384,
    thinkingLevelMap: { xhigh: "xhigh" }, compat: { thinkingFormat: "qwen-chat-template" },
  });
});

test("model-suffix requires the OpenAI-compatible sdk and offers the four profile levels by default", () => {
  const compat = { thinkingFormat: "model-suffix" };
  const main = { ...exampleModel, id: "main", thinkingLevelMap: undefined };
  const [parsed] = parseModelProviders([provider({ sdk: "openai-compatible", compat, models: [
    main, { ...main, id: "plain", reasoning: false }, { ...main, id: "custom", thinkingLevelMap: { minimal: "minimal", high: null } },
  ] })], environment);
  assert.deepEqual(parsed!.models[0]!.compat, compat);
  assert.deepEqual(parsed!.models.map(getSupportedThinkingLevels), [
    ["off", "low", "medium", "high"], ["off"], ["off", "minimal", "low", "medium"],
  ]);
  assert.throws(() => parseModelProviders([provider({ compat })], environment), /"model-suffix" requires sdk "openai-compatible"/);
  assert.throws(() => parseModelProviders([mistralProvider({ compat })], environment), /compat is not supported with sdk "mistral"/);
});

test("an alias names a model of a profile provider and its thinking levels reach that server", async (t) => {
  withProfile(t);
  const [offered] = aliasCatalog();
  assert.deepEqual(getSupportedThinkingLevels(offered!), ["off", "low", "medium", "xhigh"]);
  const runtime = runtimeOf();
  const model = runtime.getModel(ALIAS_PROVIDER, "local-model")!;
  const requests: { url: string; authorization: string | null; body: Record<string, any> }[] = [];
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    requests.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model: "example-model", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  for (const reasoning of ["off", "xhigh"] as const) {
    const result = await runtime.completeSimple(model, { messages: [{ role: "user", content: "Hello", timestamp: 1 }] }, reasoning === "off" ? {} : { reasoning });
    assert.equal(result.errorMessage, undefined);
    assert.equal(result.model, "local-model");
  }
  assert.deepEqual(requests.map((request) => [request.url, request.authorization, request.body.model]),
    Array(2).fill(["http://localhost:8000/v1/chat/completions", "Bearer example-key", "example-model"]));
  assert.deepEqual(requests.map((request) => [request.body.chat_template_kwargs.enable_thinking, request.body.reasoning_effort, "reasoning" in request.body]),
    [[false, undefined, false], [true, "xhigh", false]]);
});

test("a provider on the OpenRouter route restricts its requests to zero data retention endpoints", async (t) => {
  withProfile(t, [provider({ compat: { openRouterRouting: { zdr: true } } })]);
  const runtime = runtimeOf();
  const bodies: Record<string, any>[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model: "example-model", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const result = await runtime.completeSimple(runtime.getModel(ALIAS_PROVIDER, "local-model")!, { messages: [{ role: "user", content: "Hello", timestamp: 1 }] }, { reasoning: "medium" });
  assert.equal(result.errorMessage, undefined);
  assert.deepEqual(bodies.map((body) => body.provider), [{ zdr: true }]);
});

test("plugins complete over a profile alias with its offered levels; the relay forwards to the profile provider", async (t) => {
  withProfile(t);
  const runtime = runtimeOf();
  const payloads: Record<string, any>[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    payloads.push(JSON.parse(String(init?.body)));
    const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model: "example-model", choices: [{ index: 0, delta: { content: "Paris" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  assert.equal(aliasCompletionModel(() => Promise.resolve(runtime), "unknown"), undefined);
  const completion = aliasCompletionModel(() => Promise.resolve(runtime), "local-model")!;
  assert.deepEqual(completion.thinkingLevels, ["off", "low", "medium", "xhigh"]);
  assert.deepEqual(await completion.complete({ systemPrompt: "Be brief.", text: "Capital of France?", thinking: "low",
    temperature: 0, maxTokens: 64, timeoutMs: 5_000, signal: new AbortController().signal }), { kind: "text", text: "Paris" });
  assert.equal(payloads[0]!.model, "example-model");
  assert.equal(payloads[0]!.reasoning_effort, "low");
  const [resolved] = resolveAliases(modelRelayConfig.aliases(), modelRelayConfig.upstreams());
  assert.equal(resolved!.upstream.baseUrl, "http://localhost:8000/v1");
  assert.deepEqual(catalogEntryOf(resolved!).catalog.compat, { thinkingFormat: "qwen-chat-template" });
});

test("a profile provider streams null delta fields, reasoning and fragmented tool calls through its alias", async (t) => {
  withProfile(t);
  const runtime = runtimeOf();
  const model = runtime.getModel(ALIAS_PROVIDER, "local-model")!;
  const payloads: Record<string, any>[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    payloads.push(JSON.parse(String(init?.body)));
    const deltas = [
      { reasoning_content: "Check the input." },
      { tool_calls: [{ index: 0, id: "call-1", function: { name: "echo", arguments: "" } }] },
      { tool_calls: [{ index: 0, function: { arguments: '{"text":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"Hello"}' } }] },
      {},
    ];
    const body = deltas.map((delta, index) => `data: ${JSON.stringify({ id: "fixture", choices: [{ index: 0,
      delta: { role: null, content: null, refusal: null, audio: null, function_call: null, ...delta },
      finish_reason: index === deltas.length - 1 ? "tool_calls" : null,
    }] })}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  const result = await runtime.completeSimple(model, {
    messages: [{ role: "user", content: "Echo", timestamp: 1 }],
    tools: [{ name: "echo", description: "Echo", parameters: Type.Object({ text: Type.String() }) }],
  }, { reasoning: "low" });
  assert.equal(result.errorMessage, undefined);
  assert.equal(result.stopReason, "toolUse");
  assert.equal(result.model, "local-model");
  assert.deepEqual(result.content, [
    { type: "thinking", thinking: "Check the input." },
    { type: "toolCall", id: "call-1", name: "echo", arguments: { text: "Hello" } },
  ]);
  assert.equal(payloads[0]!.reasoning_effort, "low");
  assert.deepEqual(payloads[0]!.chat_template_kwargs, { enable_thinking: true, preserve_thinking: true });
});

test("MODEL_PROVIDERS names its AI SDK package with sdk, which sets the address rules, and prices models in USD per million tokens", () => {
  const parse = (entry: unknown) => parseModelProviders([entry], environment);
  assert.throws(() => parse(provider({ sdk: "anthropic" })), /\(local\)\.sdk "anthropic" is not supported; supported are mistral, openai-compatible/);
  assert.throws(() => parse(provider({ sdk: "openai-compatible", baseUrl: undefined })), /\(local\)\.baseUrl needs an http or https address/);
  assert.throws(() => parse(provider({ baseUrl: undefined })), /\(local\)\.baseUrl needs an http or https address/);
  assert.throws(() => parse(mistralProvider({ baseUrl: "https://api.mistral.ai/v1/" })), /baseUrl needs an http or https address without a trailing slash/);
  assert.throws(() => parse(mistralProvider({ compat: { thinkingFormat: "qwen-chat-template" } })), /\(example-mistral\)\.compat is not supported with sdk "mistral"/);
  assert.throws(() => parse(mistralProvider({ apiKey: "plain-key" })), /apiKey must be env\("NAME"\)/);
  assert.throws(() => parse(mistralProvider({ apiKey: { kind: "environment", name: "UNSET_EXAMPLE_KEY" } })), /env\("UNSET_EXAMPLE_KEY"\) to an environment variable that is not set/);
  const [mistral] = parse(mistralProvider());
  assert.equal(mistral!.baseUrl, "https://api.mistral.ai/v1");
  assert.deepEqual(mistral!.models[0], {
    id: "zai-glm-5-3", name: "zai-glm-5-3", api: "openai-completions", provider: "example-mistral", baseUrl: "https://api.mistral.ai/v1",
    sdk: "mistral", reasoning: true, input: ["text"], cost: { input: 1.4, output: 4.4, cacheRead: 0.14, cacheWrite: 0 },
    contextWindow: 1_048_576, maxTokens: 131_072, thinkingLevelMap: { minimal: null, medium: null, low: "low", high: "high", max: "max" },
  });
  assert.equal(parse(mistralProvider({ baseUrl: "https://eu.example.invalid/v1" }))[0]!.models[0]!.baseUrl, "https://eu.example.invalid/v1");
  const [compatible] = parse(provider({ sdk: "openai-compatible" }));
  assert.equal(compatible!.models[0]!.sdk, "openai-compatible");
  assert.deepEqual(compatible!.models[0]!.compat, { thinkingFormat: "qwen-chat-template" });
  assert.equal("sdk" in parse(provider())[0]!.models[0]!, false);
  assert.deepEqual(modelProviderRegistration(mistral!).config.models?.map((model) => [model.sdk, model.cost]),
    [["mistral", { input: 1.4, output: 4.4, cacheRead: 0.14, cacheWrite: 0 }]]);
});

test("an alias on a Mistral provider sends the mapped level as reasoning_effort and books cached tokens at the configured price", async (t) => {
  withProfile(t, [mistralProvider()], [mistralAlias]);
  const [offered] = aliasCatalog();
  assert.deepEqual(getSupportedThinkingLevels(offered!), ["off", "low", "high", "max"]);
  const runtime = runtimeOf(parseModelAliases([mistralAlias]));
  const model = runtime.getModel(ALIAS_PROVIDER, "team-mistral")!;
  const requests: { url: string; authorization: string | null; body: Record<string, any> }[] = [];
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    requests.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    const chunk = { id: "fixture", model: "zai-glm-5-3", choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, num_cached_tokens: 800 } };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const results = [];
  for (const reasoning of ["off", "high", "max"] as const) {
    const result = await runtime.completeSimple(model, { messages: [{ role: "user", content: "Hello", timestamp: 1 }] }, reasoning === "off" ? {} : { reasoning });
    assert.equal(result.errorMessage, undefined);
    assert.equal(result.model, "team-mistral");
    results.push(result);
  }
  assert.deepEqual(requests.map((request) => [request.url, request.authorization, request.body.model, request.body.reasoning_effort, "reasoning" in request.body]), [
    ["https://api.mistral.ai/v1/chat/completions", "Bearer example-key", "zai-glm-5-3", "low", false],
    ["https://api.mistral.ai/v1/chat/completions", "Bearer example-key", "zai-glm-5-3", "high", false],
    ["https://api.mistral.ai/v1/chat/completions", "Bearer example-key", "zai-glm-5-3", "max", false],
  ]);
  const usage = results[0]!.usage;
  assert.deepEqual([usage.input, usage.cacheRead, usage.output], [200, 800, 50]);
  assert.ok(Math.abs(usage.cost.total - (200 * 1.4 + 800 * 0.14 + 50 * 4.4) / 1_000_000) < 1e-12);
});

test("aliases can resolve models supplied by the relay runtime without a built-in provider", () => {
  const configured = parseModelProviders([provider()], environment)[0]!;
  const target = { ...configured.models[0]!, provider: "relay", id: "remote-model" };
  const aliases = parseModelAliases([{ ...alias, model: "relay/remote-model" }]);
  assert.equal(aliasCatalog(aliases, [target])[0]!.id, "local-model");
  assert.throws(() => aliasCatalog(aliases, []), /remote-model.*configured provider relay; configured model ids: none/);
});
