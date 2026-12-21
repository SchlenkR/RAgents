import assert from "node:assert/strict";
import test from "node:test";
import type { ToolScope } from "@ragents/engine";
import { searxngFunctions, SearxngError } from "../../../plugins/ragents.searxng/server/functions.ts";
import type { Hit, SearchOutput } from "../../../plugins/ragents.searxng/server/client.ts";

const baseUrl = process.env.SEARXNG_URL;
const skip = baseUrl ? false : "SEARXNG_URL is not set";

const run = async (url: string, name: string, input: object): Promise<SearchOutput> => {
  const fn = searxngFunctions({ baseUrl: url, language: "de" }).find((entry) => entry.name === name)!;
  return await fn.run({ signal: undefined } as unknown as ToolScope, "live-1", input as never) as SearchOutput;
};

const assertCompact = (hit: Hit): void => {
  assert.match(hit.url, /^https?:\/\//);
  assert.ok(hit.title.length > 0 && hit.title.length <= 160);
  assert.ok(hit.snippet.length <= 300);
  assert.doesNotMatch(`${hit.title} ${hit.snippet}`, /<\/?[a-z][^>]*>/i);
};

test("a live web search returns compact matches", { skip, timeout: 30_000 }, async () => {
  const output = await run(baseUrl!, "web_search", { query: "Grunderwerbsteuer Hessen 2026", count: 5 });

  assert.ok(output.results.length > 0 && output.results.length <= 5);
  output.results.forEach(assertCompact);
  assert.ok(JSON.stringify(output).length <= 8000);
});

test("a live news search returns the same compact shape or names the engines that failed", { skip, timeout: 30_000 }, async () => {
  try {
    const output = await run(baseUrl!, "news_search", { query: "Bundesliga", count: 3 });
    assert.ok(output.results.length <= 3);
    output.results.forEach(assertCompact);
  } catch (cause) {
    assert.ok(cause instanceof SearxngError && cause.kind === "engines", String(cause));
  }
});

test("a live search at a wrong path names the instance as the cause", { skip, timeout: 30_000 }, async () => {
  await assert.rejects(
    () => run(`${baseUrl!.replace(/\/+$/, "")}/no-such-prefix`, "web_search", { query: "tax" }),
    (cause: unknown) => cause instanceof SearxngError && cause.kind === "request" && cause.message.includes("no-such-prefix"),
  );
});
