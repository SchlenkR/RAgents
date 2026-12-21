import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

/** A plugin as a foreign author writes it: a method on the server, types of the agent runtime, a web half with state, a bundled icon and its own class. */
export const GREETING_PLUGIN: Readonly<Record<string, string>> = {
  "ragents-plugin.json": JSON.stringify({ id: "acme.greeting" }),
  "server/index.ts": `import { Type } from "typebox";
import { implement, implementChannel } from "@ragents/engine";
import { defineChannel, defineOperation } from "@ragents/engine/src/rpc/contract";
import type { ModelUpstream } from "@ragents/host/plugin-support/model-upstreams.js";
import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
export type Catalog = readonly ModelUpstream["models"][number][];
const hello = defineOperation({
  id: "acme.greeting.hello",
  description: "Greets from the bundle.",
  rights: [],
  scope: "local",
  input: Type.Object({}),
  result: Type.Object({ text: Type.String() }),
});
const changes = defineChannel({ id: "acme.greeting.changes", description: "Greeting changes.", scope: "local", params: Type.Object({}), message: Type.String() });
export const plugin: PluginModule = {
  create: () => ({ manifest: { id: "acme.greeting" }, register: (host) => {
    host.methods(implement(hello, () => ({ text: "Hello from the bundle" })));
    host.channels(implementChannel(changes, (_params, emit) => { emit("ready"); return () => undefined; }));
  } }),
};
`,
  "web/index.tsx": `import { useState } from "react";
import { Check } from "lucide-react";
import { Badge } from "@ragents/web/ui";
import type { WebPlugin } from "@ragents/web/PluginRegistry";
export const Greeting = () => {
  const [open, setOpen] = useState(false);
  return <Badge className="bg-[#0b5f4a]" onClick={() => setOpen(!open)}><Check />{open ? "open" : "closed"}</Badge>;
};
export const webPlugin: WebPlugin = { id: "acme.greeting" };
`,
};

/** The class of the greeting plugin as it stands in the compiled stylesheet. */
export const GREETING_CLASS = /bg-\\\[\\#0b5f4a\\\]/;

export const writeFiles = (folder: string, files: Readonly<Record<string, string>>): string => {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), content);
  }
  return folder;
};

/** A profile file with the neutral plugins a product needs and a model key from the environment. */
export const profileSource = (name: string, plugins: readonly string[], extra = ""): string => `import { env } from "@ragents/host/config-definition.js";
export const config = {
  host: { PORT: 4790, PRODUCT_PROFILE: ${JSON.stringify(name)}, PRODUCT_ID: "acme", PRODUCT_TITLE: "Acme", PLUGINS: ${JSON.stringify(plugins)},
    MODEL_PROVIDERS: [{ id: "openrouter", baseUrl: "https://models.invalid/v1", apiKey: env("ACME_MODEL_KEY"),
      models: [{ id: "z-ai/glm-5.3-flash", contextWindow: 262144, maxTokens: 32768, reasoning: true, input: ["text"] }] }] },
  "ragents.product": {
    DEFAULT_AGENT: "coordinator",
    AGENTS: {
      coordinator: { label: "Coordinator", promptPath: "plugin:ragents.product/preamble.hbs", tools: null, model: "z-ai/glm-5.3-flash", capabilities: "*" },
    },
  },
  ${extra}
};
`;

/** Data folders may lie in no project; the temp folder of a Mac sometimes carries a foreign package.json above it. */
export const isolatedDirectory = (prefix: string): string =>
  mkdtempSync(path.join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), prefix));

export interface Announced {
  readonly url: string;
  readonly token: string;
}

/** Waits for the announcement of a host started with --port 0; its console goes to stderr, the announcement to stdout. */
export const announcement = (child: ChildProcess, output: string[]): Promise<Announced> => new Promise((resolve, reject) => {
  createInterface({ input: child.stderr! }).on("line", (line) => output.push(line));
  createInterface({ input: child.stdout! }).on("line", (line) => {
    output.push(line);
    if (line.startsWith("{\"ragents\"")) resolve((JSON.parse(line) as { ragents: Announced }).ragents);
  });
  child.once("exit", (code) => reject(new Error(`The process exited with ${code} before its announcement:\n${output.slice(-25).join("\n")}`)));
});

export const stopChild = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await exited;
};

export const rpc = async (host: Announced, method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
  const response = await fetch(`${host.url}/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${host.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json() as { result?: unknown; error?: unknown };
  assert.equal(body.error, undefined, `${method}: ${JSON.stringify(body.error)}`);
  return body.result;
};

/** What a started host must show of the greeting bundle: its method, its web half, its class, and the web of that host. */
export const assertGreetingServed = async (host: Announced, webDirectory: string): Promise<void> => {
  const bootstrap = await rpc(host, "ragents.plugins.bootstrap") as { plugins: { id: string; web?: { entry: string } }[] };
  const entryAddress = bootstrap.plugins.find((plugin) => plugin.id === "acme.greeting")?.web?.entry;
  assert.match(entryAddress ?? "", /^\/plugins\/acme\.greeting\/web\/index\.js\?v=[A-Za-z0-9%_-]+$/);
  assert.deepEqual(await rpc(host, "acme.greeting.hello"), { text: "Hello from the bundle" }, "the server half runs");
  const document = await rpc(host, "ragents.api.openrpc") as { methods: Array<Record<string, unknown>>; "x-channels": Array<Record<string, unknown>> };
  assert.equal(document.methods.find((method) => method.name === "acme.greeting.hello")?.["x-scope"], "local");
  assert.equal(document["x-channels"].find((channel) => channel.name === "acme.greeting.changes")?.["x-owner"], "acme.greeting");
  assert.match(await rpc(host, "ragents.api.reference") as string, /## acme.greeting.hello/);
  const entry = await fetch(`${host.url}${entryAddress}`);
  assert.equal(entry.status, 200, "the web half loads without a token, as in an iframe without a cookie");
  assert.match(await entry.text(), /webPlugin/);
  assert.equal((await fetch(`${host.url}${entryAddress?.split("?")[0]}.map`)).status, 401, "the source map carries the source code and stays behind the token");
  assert.equal((await fetch(`${host.url}${entryAddress?.split("?")[0]}.map`, { headers: { authorization: `Bearer ${host.token}` } })).status, 200);
  assert.equal((await fetch(`${host.url}/plugins/acme.greeting/api/anything`)).status, 401, "only the web half is open, not everything under /plugins/");
  const plain = await fetch(`${host.url}/ragents.css`);
  assert.match(await plain.text(), GREETING_CLASS, "the bundle's classes go into the host stylesheet");
  assert.equal(plain.headers.get("cache-control"), "no-cache", "the unversioned address keeps working");
  const page = await fetch(`${host.url}/?access=${host.token}`);
  const html = await page.text();
  const versioned = /href="(\/ragents\.css\?v=[A-Za-z0-9_-]+)"/.exec(html)?.[1];
  assert.ok(versioned, "the page links the stylesheet under its content version");
  assert.equal(html, readFileSync(path.join(webDirectory, "index.html"), "utf8").replace('href="/ragents.css"', `href="${versioned}"`)
    .replace("<title>RAgents</title>", "<title>Acme</title>"), "the web comes ready-made from the host, named after the product");
  assert.equal(page.headers.get("cache-control"), "no-cache", "the page is revalidated, so it always links the current stylesheet");
  assert.ok((await (await fetch(`${host.url}/run-panel.html?access=${host.token}`)).text()).includes(`href="${versioned}"`));
  const stylesheet = await fetch(`${host.url}${versioned}`);
  assert.match(await stylesheet.text(), GREETING_CLASS);
  assert.equal(stylesheet.headers.get("cache-control"), "public, max-age=31536000, immutable", "the versioned address may be cached for good");
};
