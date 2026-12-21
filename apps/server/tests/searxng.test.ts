import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Value } from "typebox/value";
import { Journal, Orchestration, ToolRegistry, type PluginHost, type RunFunction, type ToolScope } from "@ragents/engine";
import { testServices } from "../../../packages/ragents/tests/support.ts";
import { searxngFunctions, SearxngError, type SearxngConfig } from "../../../plugins/ragents.searxng/server/functions.ts";
import { untrustedNotice, type SearchOutput } from "../../../plugins/ragents.searxng/server/client.ts";
import { compositionEnvironment, minimalFixture } from "./fixtures/profile-composition/profiles.ts";

const baseUrl = "https://searx.example.org";
const authorization = "Bearer test-token-0123456789";

interface Call {
  readonly url: URL;
  readonly headers: Headers;
}

const answering = (calls: Call[], status: number, body: unknown, headers: Readonly<Record<string, string>> = {}): typeof fetch =>
  async (input, init) => {
    calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers) });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  };

const tool = (name: string, config: Partial<SearxngConfig> & { readonly fetch: typeof fetch }): RunFunction =>
  searxngFunctions({ baseUrl, ...config }).find((entry) => entry.name === name)!;

const call = async (fn: RunFunction, input: object, signal?: AbortSignal): Promise<SearchOutput> =>
  await fn.run({ signal } as unknown as ToolScope, "call-1", input as never) as SearchOutput;

const failure = async (fn: RunFunction, input: object = { query: "tax" }): Promise<SearxngError> => {
  try { await call(fn, input); }
  catch (cause) {
    assert.ok(cause instanceof SearxngError, `Unexpected error ${String(cause)}`);
    return cause;
  }
  throw new Error("The call did not fail");
};

const hit = (index: number, extra: Record<string, unknown> = {}) => ({
  template: "default.html",
  title: `Guide ${index}`,
  url: `https://example.com/guide-${index}`,
  content: "A short excerpt",
  publishedDate: null,
  thumbnail: "https://imgs.example.com/thumb",
  engine: "duckduckgo",
  engines: ["duckduckgo", "google"],
  positions: [1, 2],
  score: 4.0,
  category: "general",
  parsed_url: ["https", "example.com", `/guide-${index}`, "", "", ""],
  ...extra,
});

const payload = (items: readonly unknown[], unresponsive: readonly (readonly string[])[] = []) => ({
  query: "tax",
  number_of_results: 0,
  results: items,
  answers: [],
  corrections: [],
  infoboxes: [],
  suggestions: ["tax rate"],
  unresponsive_engines: unresponsive,
});

test("a web search is a GET on the search address with the format and the configured defaults and sends no authorization without one", async () => {
  const calls: Call[] = [];
  const web = tool("web_search", { language: "DE-de", safeSearch: "strict", fetch: answering(calls, 200, payload([hit(1)])) });

  await call(web, { query: "  Grunderwerbsteuer Hessen  " });

  assert.equal(calls.length, 1);
  const { url, headers } = calls[0]!;
  assert.equal(url.origin + url.pathname, "https://searx.example.org/search");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    q: "Grunderwerbsteuer Hessen", format: "json", categories: "general", pageno: "1", language: "de-DE", safesearch: "2",
  });
  assert.equal(headers.get("accept"), "application/json");
  assert.equal(headers.has("authorization"), false);
});

test("without defaults the call leaves language and safe search to the instance", async () => {
  const calls: Call[] = [];

  await call(tool("web_search", { fetch: answering(calls, 200, payload([])) }), { query: "tax" });

  assert.deepEqual(Object.fromEntries(calls[0]!.url.searchParams), { q: "tax", format: "json", categories: "general", pageno: "1" });
});

test("the authorization goes into a header and never into the address", async () => {
  const calls: Call[] = [];

  await call(tool("web_search", { authorization: `  ${authorization}  `, fetch: answering(calls, 200, payload([])) }), { query: "tax" });

  assert.equal(calls[0]!.headers.get("authorization"), authorization);
  assert.equal(calls[0]!.url.href.includes("test-token"), false);
});

test("a base URL with a path keeps the path and loses a trailing slash", async () => {
  const calls: Call[] = [];

  await call(tool("web_search", { baseUrl: "http://localhost:8080/searx/", fetch: answering(calls, 200, payload([])) }), { query: "tax" });

  assert.equal(calls[0]!.url.origin + calls[0]!.url.pathname, "http://localhost:8080/searx/search");
});

test("a call overrides the defaults and restricts the age with a word", async () => {
  const calls: Call[] = [];
  const web = tool("web_search", { language: "de", fetch: answering(calls, 200, payload([])) });

  await call(web, { query: "tax", count: 3, offset: 2, language: "EN-gb", freshness: "Week" });
  await call(web, { query: "tax", language: "ALL" });

  assert.deepEqual(Object.fromEntries(calls[0]!.url.searchParams), {
    q: "tax", format: "json", categories: "general", pageno: "3", language: "en-GB", time_range: "week",
  });
  assert.equal(calls[1]!.url.searchParams.get("language"), "all");
  for (const input of [{ freshness: "yesterday" }, { freshness: "2026-01-01to2026-03-31" }, { language: "deutsch" }, { language: "de_DE" }, { query: "   " }]) {
    const error = await failure(web, { query: "tax", ...input });
    assert.equal(error.kind, "request");
  }
  assert.equal(calls.length, 2, "invalid input must not reach the network");
});

test("a web result keeps only title, address, excerpt and date and says that it is untrusted", async () => {
  const web = tool("web_search", { fetch: answering([], 200, payload([
    hit(1, { content: "<strong>6,0 %</strong> tax &amp; fees in Hesse &#x27;2026&#x27;, rates &lt; 7 % and x < 5\n\n  apply", publishedDate: "2026-10-04T16:34:01" }),
    hit(2, { publishedDate: "next week" }),
    hit(3, { content: undefined }),
    hit(4, { url: "javascript:alert(1)" }),
    hit(5, { title: " " }),
    "not an object",
  ])) });

  const output = await call(web, { query: "tax" });

  assert.deepEqual(output, {
    notice: untrustedNotice,
    results: [
      { title: "Guide 1", url: "https://example.com/guide-1", snippet: "6,0 % tax & fees in Hesse '2026', rates < 7 % and x < 5 apply", age: "2026-10-04" },
      { title: "Guide 2", url: "https://example.com/guide-2", snippet: "A short excerpt" },
      { title: "Guide 3", url: "https://example.com/guide-3", snippet: "" },
    ],
  });
  assert.equal(JSON.stringify(output).includes("suggestions"), false);
});

test("an answer without matches is an empty list", async () => {
  const web = tool("web_search", { fetch: answering([], 200, payload([])) });

  assert.deepEqual(await call(web, { query: "tax" }), { notice: untrustedNotice, results: [] });
});

test("long titles and excerpts are cut without splitting a character", async () => {
  const web = tool("web_search", { fetch: answering([], 200, payload([hit(1, { title: "T".repeat(500), content: `${"a".repeat(296)}\u{1F600}\u{1F600}b` })])) });

  const [first] = (await call(web, { query: "tax" })).results;

  assert.equal(first!.title.length, 160);
  assert.ok(first!.title.endsWith("..."));
  assert.equal(first!.snippet, `${"a".repeat(296)}...`);
});

test("the count cuts the page and names the matches it left out", async () => {
  const web = tool("web_search", { fetch: answering([], 200, payload(Array.from({ length: 24 }, (_, index) => hit(index)))) });

  const defaulted = await call(web, { query: "tax" });
  const narrow = await call(web, { query: "tax", count: 2 });
  const wide = await call(web, { query: "tax", count: 20 });

  assert.equal(defaulted.results.length, 8);
  assert.equal(defaulted.omitted, 16);
  assert.deepEqual(narrow.results.map((entry) => entry.title), ["Guide 0", "Guide 1"]);
  assert.equal(narrow.omitted, 22);
  assert.equal(wide.results.length, 20);
  assert.equal(wide.omitted, 4);
  assert.equal("omitted" in (await call(tool("web_search", { fetch: answering([], 200, payload([hit(1)])) }), { query: "tax" })), false);
});

test("the answer stays within the character limit and counts the matches it left out", async () => {
  const items = Array.from({ length: 20 }, (_, index) => hit(index, { content: "d".repeat(300) }));
  const web = tool("web_search", { maxResultChars: 2000, fetch: answering([], 200, payload(items)) });

  const output = await call(web, { query: "tax", count: 20 });

  assert.ok(output.results.length >= 3 && output.results.length < 20);
  assert.equal(output.omitted, 20 - output.results.length);
  assert.ok(JSON.stringify(output.results).length <= 2000);
  const single = tool("web_search", { maxResultChars: 500, fetch: answering([], 200, payload(items.slice(0, 2))) });
  assert.equal((await call(single, { query: "tax" })).results.length, 1);
});

test("a news search asks for the news category and names the host of the article", async () => {
  const calls: Call[] = [];
  const news = tool("news_search", { language: "de", fetch: answering(calls, 200, payload([
    hit(1, { url: "https://www.news.example.com/a", title: "Rates change", content: "Headline text", publishedDate: "2026-10-28T11:58:06+00:00", category: "news" }),
    hit(2, { url: "https://news.example.org/b", title: "No date", content: "Other text", category: "news" }),
  ])) });

  const output = await call(news, { query: "tax", freshness: "day", count: 2 });

  assert.deepEqual(Object.fromEntries(calls[0]!.url.searchParams), {
    q: "tax", format: "json", categories: "news", pageno: "1", language: "de", time_range: "day",
  });
  assert.deepEqual(output.results, [
    { title: "Rates change", url: "https://www.news.example.com/a", snippet: "Headline text", age: "2026-10-28", source: "news.example.com" },
    { title: "No date", url: "https://news.example.org/b", snippet: "Other text", source: "news.example.org" },
  ]);
});

test("the functions are native tools with closed input and describe the content as untrusted", () => {
  const functions = searxngFunctions({ baseUrl, fetch: answering([], 200, {}) });

  assert.deepEqual(functions.map((fn) => fn.name), ["web_search", "news_search"]);
  for (const fn of functions) {
    assert.notEqual(fn.nativeTool, false);
    assert.match(`${fn.description} ${fn.longDescription ?? ""}`, /untrusted/);
    assert.equal(Value.Check(fn.schema, { query: "tax" }), true);
    assert.equal(Value.Check(fn.schema, { query: "tax", count: 20, offset: 9, freshness: "week", language: "de" }), true);
    for (const input of [{}, { query: "" }, { query: "x".repeat(401) }, { query: "tax", count: 0 }, { query: "tax", count: 21 }, { query: "tax", offset: 10 }, { query: "tax", country: "DE" }, { query: "tax", unknown: 1 }]) {
      assert.equal(Value.Check(fn.schema, input), false, JSON.stringify(input));
    }
    assert.equal(Value.Check(fn.resultSchema, { notice: "n", results: [{ title: "t", url: "u", snippet: "s", age: "a", source: "h" }], omitted: 1 }), true);
  }
});

test("a missing JSON format, a missing login and a wrong address name the cause and never the authorization", async () => {
  const forbidden = await failure(tool("web_search", { authorization, fetch: answering([], 403, "<!doctype html><title>403 Forbidden</title>") }));
  assert.equal(forbidden.kind, "format");
  assert.match(forbidden.message, /searx\.example\.org.*HTTP 403.*add json to search\.formats in its settings\.yml/);

  const unauthorized = await failure(tool("news_search", { authorization, fetch: answering([], 401, "") }));
  assert.equal(unauthorized.kind, "auth");
  assert.match(unauthorized.message, /requires authentication.*authorization setting/);

  const missing = await failure(tool("web_search", { fetch: answering([], 404, "not found") }));
  assert.equal(missing.kind, "request");
  assert.match(missing.message, /without \/search/);

  const invalid = await failure(tool("web_search", { fetch: answering([], 400, { error: "Invalid value decade for parameter time_range" }) }));
  assert.equal(invalid.kind, "request");
  assert.match(invalid.message, /HTTP 400: Invalid value decade for parameter time_range\)/);

  for (const error of [forbidden, unauthorized, missing, invalid]) assert.equal(error.message.includes("test-token"), false);
});

test("a rate limit names the wait when the instance sends one, and an outage says to retry", async () => {
  const limited = await failure(tool("web_search", { fetch: answering([], 429, "Too Many Requests", { "retry-after": "30" }) }));
  assert.equal(limited.kind, "rate-limit");
  assert.equal(limited.retryAfterSeconds, 30);
  assert.match(limited.message, /Retry in about 30 s\./);

  const bare = await failure(tool("web_search", { fetch: answering([], 429, "") }));
  assert.equal(bare.kind, "rate-limit");
  assert.equal(bare.retryAfterSeconds, undefined);
  assert.match(bare.message, /Try again shortly\./);

  const outage = await failure(tool("web_search", { fetch: answering([], 502, "<html>bad gateway</html>") }));
  assert.equal(outage.kind, "unavailable");
  assert.match(outage.message, /HTTP 502.*Try again shortly/);
});

test("an empty list with engines that did not answer is a failure, a list with matches is not", async () => {
  const silent = [["bing news", "parse error"], ["reuters", "HTTP error"], ["google news", "CAPTCHA"], ["duckduckgo news", "timeout"], ["brave.news", "timeout"], ["qwant news", "timeout"], ["bare"]];
  const empty = await failure(tool("news_search", { fetch: answering([], 200, payload([], silent)) }));
  assert.equal(empty.kind, "engines");
  assert.match(empty.message, /no matches, and some of its engines did not answer: bing news \(parse error\), reuters \(HTTP error\), google news \(CAPTCHA\), duckduckgo news \(timeout\), brave\.news \(timeout\) and 2 more\./);
  assert.match(empty.message, /may be a failure instead of a real absence/);

  const partial = await call(tool("news_search", { fetch: answering([], 200, payload([hit(1)], silent)) }), { query: "tax" });
  assert.equal(partial.results.length, 1);
  assert.equal(JSON.stringify(partial).includes("reuters"), false);

  assert.deepEqual(await call(tool("web_search", { fetch: answering([], 200, payload([], [])) }), { query: "tax" }), { notice: untrustedNotice, results: [] });
  assert.deepEqual(await call(tool("web_search", { fetch: answering([], 200, { ...payload([]), unresponsive_engines: "none" }) }), { query: "tax" }), { notice: untrustedNotice, results: [] });
});

test("a network failure, a timeout and a broken answer are told apart from a cancellation", async () => {
  const unreachable = await failure(tool("web_search", { fetch: async () => { throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND searx.example.org") }); } }));
  assert.equal(unreachable.kind, "network");
  assert.match(unreachable.message, /searx\.example\.org could not be reached: getaddrinfo ENOTFOUND searx\.example\.org\. Check that the instance is running/);

  const waiting: typeof fetch = (_input, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
  const slow = await failure(tool("web_search", { timeoutSeconds: 0.05, fetch: waiting }));
  assert.equal(slow.kind, "timeout");
  assert.match(slow.message, /did not answer within 0\.05 seconds/);

  const controller = new AbortController();
  const pending = call(tool("web_search", { fetch: waiting }), { query: "tax" }, controller.signal);
  controller.abort(new Error("stopped by the run"));
  await assert.rejects(pending, (cause: unknown) => !(cause instanceof SearxngError) && cause instanceof Error && cause.message === "stopped by the run");

  const page = await failure(tool("web_search", { fetch: answering([], 200, "<!doctype html><title>Sign in</title>") }));
  assert.equal(page.kind, "response");
  assert.match(page.message, /not JSON.*login page/);
  assert.equal((await failure(tool("web_search", { fetch: answering([], 200, { results: "no list" }) }))).kind, "response");
  assert.equal((await failure(tool("web_search", { fetch: answering([], 200, { web: { results: [] } }) }))).kind, "response");
});

test("the settings are checked when the functions are created", () => {
  const fetchNothing = answering([], 200, {});

  for (const wrong of ["", "searx.example.org", "ftp://searx.example.org", "https://user:secret@searx.example.org", "https://searx.example.org/?q=1", "https://searx.example.org/#top"]) {
    assert.throws(() => searxngFunctions({ baseUrl: wrong, fetch: fetchNothing }), /The base URL must/, wrong);
  }
  assert.throws(() => searxngFunctions({ baseUrl, authorization: "  ", fetch: fetchNothing }), /authorization must be the value of an Authorization header/);
  assert.throws(() => searxngFunctions({ baseUrl, authorization: "Bearer a\nb", fetch: fetchNothing }), /authorization must be the value of an Authorization header/);
  assert.throws(() => searxngFunctions({ baseUrl, language: "deutsch", fetch: fetchNothing }), /default language must be a language code/);
  assert.throws(() => searxngFunctions({ baseUrl, safeSearch: "none" as never, fetch: fetchNothing }), /safe search mode must be off, moderate or strict/);
  assert.throws(() => searxngFunctions({ baseUrl, timeoutSeconds: 0, fetch: fetchNothing }), /timeout must be a positive/);
  assert.throws(() => searxngFunctions({ baseUrl, maxResultChars: 100, fetch: fetchNothing }), /at least 500/);
});

test("the library entry needs only the engine and typebox, so an embedding host can import it", () => {
  const folder = path.join(import.meta.dirname, "../../../plugins/ragents.searxng");
  const specifiers = ["functions.ts", "client.ts"].flatMap((file) =>
    [...readFileSync(path.join(folder, "server", file), "utf8").matchAll(/(?:from|import)\s+"([^"]+)"/g)].map((match) => match[1]!));

  assert.deepEqual([...new Set(specifiers)].sort(), ["./client.js", "@ragents/engine", "typebox"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(folder, "ragents-plugin.json"), "utf8")).exports.server, ["server/functions"]);
});

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), "ragents-searxng-"));
const workspaceDirectory = path.join(temporaryDirectory, "workspace");
mkdirSync(workspaceDirectory);
const environment = { ...compositionEnvironment, DATA_DIR: path.join(temporaryDirectory, "data"), SEARXNG_URL: undefined, SEARXNG_AUTHORIZATION: undefined, SEARXNG_LANGUAGE: undefined, SEARXNG_SAFESEARCH: undefined, SEARXNG_TIMEOUT_SECONDS: undefined };
const previousEnvironment = new Map(Object.keys(environment).map((key) => [key, process.env[key]]));
const restore = (values: Iterable<readonly [string, string | undefined]>): void => {
  for (const [key, value] of values) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};
restore(Object.entries(environment));
const hosts: PluginHost[] = [];
const services = testServices();
const journal = new Journal(":memory:", services);
const runtime = new Orchestration(journal, services);
after(async () => {
  try { await Promise.all(hosts.map((host) => host.lifecycle.shutdown())); }
  finally {
    restore(previousEnvironment);
    journal.close();
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

const { loadPlugins } = await import("../src/profile/plugin-discovery.ts");
const { composeProfile } = await import("../src/profile/compose.ts");

const composed = async (settings: Readonly<Record<string, string>>, more: readonly string[] = []): Promise<PluginHost> => {
  restore(Object.entries({ ...environment, ...settings }));
  const plugins = [...minimalFixture.plugins, ...more, "ragents.searxng"];
  const loaded = await loadPlugins(plugins);
  const host = composeProfile(
    { product: minimalFixture.product, pluginIds: plugins, modules: loaded.modules, web: loaded.web, executor: loaded.executor },
    {
      ensureSession: () => {},
      ensureWorkspaceAccess: () => {},
      runtime: () => runtime,
      sessionWorkspaceFor: () => Promise.resolve({
        cwd: workspaceDirectory,
        currentRoot: () => Promise.resolve(workspaceDirectory),
        runOperation: <T>(operation: () => Promise<T>) => operation(),
      }),
    },
  );
  hosts.push(host);
  return host;
};

const searchTools = (host: PluginHost): readonly string[] => host.tools.describe().map((entry) => entry.name).filter((name) => name.endsWith("_search")).sort();

test("a profile with the address offers both functions and keeps the authorization out of child processes", async () => {
  const host = await composed({ SEARXNG_URL: baseUrl, SEARXNG_AUTHORIZATION: authorization, SEARXNG_LANGUAGE: "de", SEARXNG_SAFESEARCH: "off", SEARXNG_TIMEOUT_SECONDS: "5" });

  assert.deepEqual(searchTools(host), ["news_search", "web_search"]);
  assert.deepEqual(host.config.entries().filter((entry) => entry.key.startsWith("SEARXNG_")).map((entry) => [entry.key, entry.source, entry.secret === true]), [
    ["SEARXNG_URL", "environment", false],
    ["SEARXNG_AUTHORIZATION", "environment", true],
    ["SEARXNG_LANGUAGE", "environment", false],
    ["SEARXNG_SAFESEARCH", "environment", false],
    ["SEARXNG_TIMEOUT_SECONDS", "environment", false],
  ]);
  assert.ok(host.config.secretKeys().includes("SEARXNG_AUTHORIZATION"));
  assert.ok(host.publicProfile().plugins.some((entry) => entry.id === "ragents.searxng"));
});

test("a profile without the address stops the start with the name of the key", async () => {
  await assert.rejects(() => composed({}), /SEARXNG_URL is missing/);
});

test("a wrong setting stops the start with the name of the key", async () => {
  await assert.rejects(() => composed({ SEARXNG_URL: "searx.example.org" }), /SEARXNG_URL must be an http or https address/);
  await assert.rejects(() => composed({ SEARXNG_URL: "https://user:secret@searx.example.org" }), /SEARXNG_URL must not contain a user name or password/);
  await assert.rejects(() => composed({ SEARXNG_URL: baseUrl, SEARXNG_AUTHORIZATION: "Bearer a\nb" }), (cause: unknown) =>
    cause instanceof Error && /SEARXNG_AUTHORIZATION must be the value of an Authorization header/.test(cause.message) && !cause.message.includes("Bearer a"));
  await assert.rejects(() => composed({ SEARXNG_URL: baseUrl, SEARXNG_LANGUAGE: "deutsch" }), /SEARXNG_LANGUAGE must be a language code/);
  await assert.rejects(() => composed({ SEARXNG_URL: baseUrl, SEARXNG_SAFESEARCH: "none" }), /SEARXNG_SAFESEARCH must be off, moderate or strict/);
  await assert.rejects(() => composed({ SEARXNG_URL: baseUrl, SEARXNG_TIMEOUT_SECONDS: "-1" }), /SEARXNG_TIMEOUT_SECONDS must be a positive number/);
});

test("a profile with SearXNG and an active Brave Search stops the start because both offer web_search", async () => {
  const host = await composed({ SEARXNG_URL: baseUrl, BRAVE_API_KEY: "test-key" }, ["ragents.brave-search"]);
  const registry = new ToolRegistry();

  assert.throws(() => { for (const contributor of host.tools.entries()) registry.register(contributor); }, /ragents\.searxng:function:web_search declares web_search, already declared by ragents\.brave-search:function:web_search/);
});
