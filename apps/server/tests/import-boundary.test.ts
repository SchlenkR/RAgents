import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { commands } from "../../../scripts/package/ragents.mjs";
import { hostApiModules } from "../src/host-api.ts";
import { hostRoot } from "../src/host-version.ts";
import { isolatedDirectory, writeFiles } from "./foreign-plugin-fixture.ts";

// The host locates its finished pages for startup checks and HTTP delivery.
const SERVE_WEB = [
  "apps/server/src/host-web.ts: apps/web/dist",
];

// Building web halves needs their compiler settings, dependencies, class scanner and host API registry.
const BUILD_PLUGIN_WEB = [
  "apps/server/src/plugin-build/build.ts: @tailwindcss/oxide",
  "apps/server/src/plugin-build/build.ts: apps/web/node_modules",
  "apps/server/src/plugin-build/host-api-names.ts: apps/web",
  "apps/server/src/plugin-build/host-api-names.ts: apps/web/src",
  "apps/server/src/plugin-build/host-api-names.ts: apps/web/src/main.tsx",
  "apps/server/src/plugin-build/host-api-names.ts: apps/web/tsconfig.json",
  "apps/server/src/plugin-build/typecheck.ts: apps/web/tsconfig.plugin.json",
];

// The host stylesheet combines the shell and shared controls. A frame only scans the shared controls and its own sources.
const BUILD_STYLESHEETS = [
  "apps/server/src/plugin-support/actor-programs/tailwind.ts: @tailwindcss/node",
  "apps/server/src/plugin-support/actor-programs/tailwind.ts: @tailwindcss/oxide",
  "apps/server/src/plugin-support/actor-programs/tailwind.ts: packages/ui/src/",
  "apps/server/src/web-stylesheet.ts: @tailwindcss/node",
  "apps/server/src/web-stylesheet.ts: @tailwindcss/oxide",
  "apps/server/src/web-stylesheet.ts: apps/web/src",
  "apps/server/src/web-stylesheet.ts: apps/web/src/ui/tailwind.css",
  "apps/server/src/web-stylesheet.ts: packages/ui/src",
];

// Only the mini-app compiler resolves the controls, their declarations and the frame runtime.
const BUILD_VIEWS = [
  "apps/server/src/plugin-support/actor-programs/build-cache.ts: packages/ui/src",
  "apps/server/src/plugin-support/actor-programs/app-project.ts: packages/ui/package.json",
  "apps/server/src/plugin-support/actor-programs/client-compiler.ts: packages/ui/package.json",
  "apps/server/src/plugin-support/actor-programs/client-compiler.ts: packages/ui/src/actor-programs/client-ui/index.tsx",
  "apps/server/src/plugin-support/actor-programs/client-contracts.ts: packages/ui/src/actor-programs/client-ui/contracts.d.ts",
  "apps/server/src/plugin-support/actor-programs/client-runtime.ts: packages/ui/src/actor-programs/client-ui/index.tsx",
  "apps/server/src/plugin-support/actor-programs/client-runtime.ts: packages/ui/src/actor-programs/client-ui/frame-layout.ts",
  "apps/server/src/plugin-support/actor-programs/client-runtime.ts: packages/ui/src/run-panel/input-bridge.ts",
];

const webApi = new Set(hostApiModules("web"));
const react = /^(react|react-dom)(\/|$)/;
const ui = /^(react|react-dom|@base-ui\/react|lucide-react|@schlenkr\/quassel|quassel|tailwindcss|@tailwindcss)(\/|$)/;
const sharedUi = /^packages\/ui(\/|$)/;
const web = /^apps\/web(\/|$)/;
const pluginServer = /^plugins\/[^/]+\/(server\/|executor\/|contract\.ts$|executor\.ts$)/;
const pluginWeb = /^plugins\/[^/]+\/web(\/|$)/;

const agentHost = /^packages\/ragents-ahp\//;
const claude = /^packages\/ragents-claude\//;
const claudeBinding = /^packages\/ragents-claude\/(src\/agent-host|tests)\//;

const forbidden = (file: string, target: string): boolean => {
  // The agent host package serves any backend, so it knows nothing else of this repository.
  if (agentHost.test(file) && (/^@ragents\//.test(target) || (/^(apps|packages|plugins|scripts)\//.test(target) && !agentHost.test(target)))) return true;
  // Claude Code runs without RAgents; only its binding knows the agent host.
  if (claude.test(file) && !claude.test(target) && (/^@ragents\//.test(target) || /^(apps|packages|plugins|scripts)\//.test(target))) {
    return !claudeBinding.test(file) || !(target === "@ragents/ahp" || agentHost.test(target));
  }
  if (file.startsWith("packages/")) {
    if (/^packages\/[^/]+\/tests\//.test(file) && /^plugins\/[^/]+\/server\//.test(target)) return false;
    return /^(apps|plugins)(\/|$)/.test(target) || (!sharedUi.test(file) && (ui.test(target) || sharedUi.test(target)));
  }
  if (file.startsWith("apps/server/src/")) return web.test(target) || sharedUi.test(target) || (ui.test(target) && target !== "@schlenkr/quassel/events");
  if (pluginServer.test(file)) return web.test(target) || pluginWeb.test(target) || sharedUi.test(target) || react.test(target);
  if (pluginWeb.test(file)) return /^(apps|plugins\/[^/]+)\/server(\/|$)/.test(target);
  return web.test(target);
};

const relative = (root: string, file: string): string => path.relative(root, file).split(path.sep).join("/");

const resolveTarget = (root: string, file: string, specifier: string): string => {
  const name = specifier.replace(/[?#].*$/, "")
    .replace(/^@ragents\/web(?=\/|$)/, "apps/web/src")
    .replace(/^@ragents\/host(?=\/|$)/, "apps/server/src")
    .replace(/^@ragents\/ui(?=\/|$)/, "packages/ui/src")
    .replace(/^@ragents\/plugins(?=\/|$)/, "plugins")
    .replace(/^ragents-vscode(?=\/|$)/, "apps/vscode");
  const target = name.startsWith(".") ? path.posix.join(path.posix.dirname(file), name) : path.posix.normalize(name);
  if (!/^(apps|packages|plugins|scripts)\//.test(target) || target.endsWith("/")) return target;
  const module = ts.resolveModuleName(`./${target}`, path.join(root, "index.ts"), { moduleResolution: ts.ModuleResolutionKind.Bundler }, ts.sys).resolvedModule;
  return module ? relative(root, module.resolvedFileName) : target;
};

const targets = (root: string, file: string, code: string): readonly string[] => {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
  const found = new Set<string>();
  const add = (value: ts.Node | undefined) => {
    if (!value || !ts.isStringLiteralLike(value)) return;
    if (pluginWeb.test(file) && webApi.has(value.text.replace(/\.(js|ts|tsx)$/, ""))) return;
    found.add(resolveTarget(root, file, value.text));
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal);
    if (ts.isExternalModuleReference(node)) add(node.expression);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || ["require", "require.resolve", "import.meta.resolve"].includes(node.expression.getText(source)))) add(node.arguments[0]);
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateSpan(node)) {
      const value = ts.isTemplateSpan(node) ? node.literal.text.replace(/^\//, "") : node.text;
      if (/^(apps|packages|plugins|\.{1,2})\//.test(value)) found.add(resolveTarget(root, file, value));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
};

const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

const findings = (root: string, entries: readonly string[]): readonly string[] => {
  const sources = ts.sys.readDirectory(root, extensions, ["**/node_modules", "**/dist"], [
    "packages/**/*", "apps/server/src/**/*", "plugins/*/server/**/*", "plugins/*/web/**/*",
    "plugins/*/contract.ts", "plugins/*/executor.ts", "plugins/*/executor/**/*",
  ]);
  const files = new Set([...entries, ...sources.map((file) => relative(root, file))]);
  const found: string[] = [];
  for (const file of files) {
    for (const target of targets(root, file, readFileSync(path.join(root, file), "utf8"))) {
      if (forbidden(file, target)) found.push(`${file}: ${target}`);
      if (/^(scripts|plugins)\//.test(target) && extensions.includes(path.extname(target))) files.add(target);
    }
  }
  return found.sort();
};

test("packages, server, plugin halves and command line tools keep their import directions", () => {
  const found = findings(hostRoot(), ["scripts/package/ragents.mjs", ...Object.values(commands)]);
  assert.deepEqual(found, [...SERVE_WEB, ...BUILD_PLUGIN_WEB, ...BUILD_STYLESHEETS, ...BUILD_VIEWS].sort());
});

test("packages and the host reject UI imports including types, subpaths and re-exports", () => {
  const packages = "packages/example/src/index.ts";
  const host = "apps/server/src/example.ts";
  for (const name of ["react", "react/jsx-runtime", "react-dom/client", "@base-ui/react/button", "lucide-react", "@schlenkr/quassel", "tailwindcss", "@tailwindcss/node"]) {
    for (const file of [packages, host]) {
      const imports = targets(hostRoot(), file, `import type { T } from "${name}";`);
      assert.deepEqual(imports.filter((target) => forbidden(file, target)), [name]);
    }
  }
  assert.ok(forbidden(packages, "@schlenkr/quassel/events"));
  assert.ok(!forbidden(host, "@schlenkr/quassel/events"));
  assert.ok(forbidden(host, "@schlenkr/quassel/events/private"));
  assert.deepEqual(targets(hostRoot(), host, 'export * from "react"; import("react-dom/client");'), ["react", "react-dom/client"]);
  assert.deepEqual(targets(hostRoot(), host, 'const label = "react"; // import "react-dom";'), []);
});

test("paths are relative to the importer, including URL paths and dependencies of CLI commands", (t) => {
  const root = isolatedDirectory("ragents-import-boundary-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFiles(root, {
    "apps/web/src/view.ts": "",
    "packages/ui/src/control.tsx": 'import "react"; import "../../../apps/web/src/view";',
    "packages/ragents-ahp/src/index.ts": 'import "ws"; import "./host.ts"; import "@ragents/engine"; import type { Run } from "../../core/src/index";',
    "packages/ragents-ahp/src/host.ts": "",
    "packages/ragents-claude/src/session.ts": 'import type { AgentBackend } from "@ragents/ahp"; import "./events.ts";',
    "packages/ragents-claude/src/events.ts": "",
    "packages/ragents-claude/src/agent-host/chat.ts": 'import type { AgentBackend } from "@ragents/ahp"; import "../session.ts"; import "@ragents/engine";',
    "packages/ragents-ahp/tests/host.ts": 'import "../src/index.ts"; import "../../../scripts/cli";',
    "packages/core/src/index.ts": 'import "@ragents/ui"; export * from "../../ui/src/control.js";',
    "apps/server/src/control.ts": 'import "@ragents/ui/control.tsx";',
    "packages/demo/tests/check.ts": 'import "react"; import "../../../plugins/demo/server/main.js"; import "../../../apps/web/src/view.js";',
    "plugins/demo/web/api.ts": 'import "@ragents/host/plugin-support/actor-programs/contract"; import "@ragents/host/server";',
    "packages/demo/src/index.ts": 'export * from "../../../apps/web/src/view.js"; import "@ragents/plugins/demo/contract";',
    "apps/server/src/main.ts": 'import "@ragents/web/view"; import "./web/view.js";',
    "apps/server/src/web/view.ts": "",
    "apps/server/src/nested/paths.ts": 'new URL("../../../web/src/view.ts", import.meta.url); const css = "apps/web/src/style.css";',
    "plugins/demo/server/main.ts": 'import("../web/ui.js");',
    "plugins/demo/contract.ts": 'import type { Props } from "react";',
    "plugins/demo/executor.ts": 'export { view } from "@ragents/plugins/demo/web/ui";',
    "plugins/demo/web/ui.tsx": 'import "../server/main.js";',
    "scripts/cli.ts": 'import("./sub/helper.js");',
    "scripts/sub/helper.ts": 'export type T = import("../../apps/web/src/view").T;',
    "scripts/unrelated.ts": 'import "@ragents/web/view";',
  });
  assert.deepEqual(findings(root, ["scripts/cli.ts"]), [
    "apps/server/src/control.ts: packages/ui/src/control.tsx",
    "apps/server/src/main.ts: apps/web/src/view.ts",
    "apps/server/src/nested/paths.ts: apps/web/src/style.css",
    "apps/server/src/nested/paths.ts: apps/web/src/view.ts",
    "packages/core/src/index.ts: packages/ui/src",
    "packages/core/src/index.ts: packages/ui/src/control.tsx",
    "packages/demo/src/index.ts: apps/web/src/view.ts",
    "packages/demo/src/index.ts: plugins/demo/contract.ts",
    "packages/demo/tests/check.ts: apps/web/src/view.ts",
    "packages/demo/tests/check.ts: react",
    "packages/ragents-ahp/src/index.ts: @ragents/engine",
    "packages/ragents-ahp/src/index.ts: packages/core/src/index.ts",
    "packages/ragents-ahp/tests/host.ts: scripts/cli.ts",
    "packages/ragents-claude/src/agent-host/chat.ts: @ragents/engine",
    "packages/ragents-claude/src/session.ts: @ragents/ahp",
    "packages/ui/src/control.tsx: apps/web/src/view.ts",
    "plugins/demo/contract.ts: react",
    "plugins/demo/executor.ts: plugins/demo/web/ui.tsx",
    "plugins/demo/server/main.ts: plugins/demo/web/ui.tsx",
    "plugins/demo/web/api.ts: apps/server/src/server",
    "plugins/demo/web/ui.tsx: plugins/demo/server/main.ts",
    "scripts/sub/helper.ts: apps/web/src/view.ts",
  ]);
});
