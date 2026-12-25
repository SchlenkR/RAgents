import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { safeProcessEnvironment } from "@ragents/workspace-executor";
import { configurationTargets, configurationVariable, distinctSettings, HOST_LAUNCH_KEYS, launchValue, parseSetting, settingArguments, withLaunchValues } from "../src/configuration-variables.ts";

const known = ["ragents.lsp-roslyn", "ragents.workspace", "acme.tickets", "acme.archive"];

const declared = {
  host: [{ key: "PORT" }, { key: "DATA_DIR" }, { key: "PLUGINS" }, { key: "PRODUCT_PROFILE" }, { key: "TITLE_MODEL" }, { key: "ACCESS_TOKEN", secret: true }],
  plugins: {
    "ragents.lsp-roslyn": [{ key: "ROSLYN_SOLUTION_PREFERRED" }, { key: "ROSLYN_SOLUTION_ON_START" }],
    "acme.tickets": [{ key: "LABEL" }, { key: "TICKETS_URL" }, { key: "TICKETS_PIN", secret: true }],
    "acme.archive": [{ key: "LABEL" }],
  },
} as const;

const start = (config: string, environment: Readonly<Record<string, string>>, sections: readonly (readonly [string, string])[] = [], settings: readonly string[] = []) => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-configuration-variables-"));
  try {
    writeFileSync(path.join(directory, "ragents.config.demo.ts"), `const env = (name) => ({ kind: "environment", name });
export const config = ${config};
`);
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import { applySettings, loadConfigFile, parseSetting, validateConfiguration, validateConfigurationVariables } from "./src/config-file.ts";
      import { declaredEnvironment } from "./src/plugin-support/plugin-config.ts";
      import { sandboxEnvironment } from "@ragents/workspace-executor/src/context.ts";
      const declared = ${JSON.stringify(declared)};
      const known = ${JSON.stringify(known)};
      try {
        applySettings(${JSON.stringify(settings)}.map(parseSetting));
        await loadConfigFile(${JSON.stringify(directory)});
        validateConfigurationVariables(known);
        validateConfiguration({ hostDescriptors: declared.host, knownPluginIds: known, activePluginIds: Object.keys(declared.plugins), declaredFor: (id) => declared.plugins[id] });
        const values = ${JSON.stringify(sections)}.map(([section, key]) => declaredEnvironment(section, [{ key, source: "environment" }]).optional(key) ?? null);
        const child = sandboxEnvironment(process.env, { base: "inherited", home: { home: "/home/user" } });
        console.log(JSON.stringify({ values, port: process.env.PORT ?? null, child }));
      } catch (error) { console.log(JSON.stringify({ error: error.message })); }
    `], { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf8", timeout: 30_000,
      env: { ...safeProcessEnvironment(process.env), PRODUCT_PROFILE: "demo", ...environment } });
    assert.equal(child.status, 0, child.stderr);
    const lines = child.stdout.trim().split("\n");
    const result = JSON.parse(lines.at(-1)!) as { values?: readonly (string | null)[]; port?: string | null; child?: Readonly<Record<string, string>>; error?: string };
    return { ...result, notices: lines.slice(0, -1).join("\n") };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

test("a variable names the section and the key; built-in plugins drop ragents.", () => {
  assert.equal(configurationVariable("ragents.lsp-roslyn", "ROSLYN_SOLUTION_PREFERRED"), "RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED");
  assert.equal(configurationVariable("acme.tickets", "TICKETS_URL"), "RAGENTS__ACME_TICKETS__TICKETS_URL");
  assert.equal(configurationVariable("host", "TITLE_MODEL"), "RAGENTS__HOST__TITLE_MODEL");
  assert.deepEqual(configurationTargets(known, { RAGENTS__ACME_TICKETS__A__B: "x", RAGENTS_CWD: "/home/user" }),
    [{ variable: "RAGENTS__ACME_TICKETS__A__B", section: "acme.tickets", key: "A__B" }]);
});

test("two plugins with the same variable name, or one that claims the host section, are an error", () => {
  assert.throws(() => configurationTargets(["acme.tickets", "acme-tickets"], {}), /The plugin acme\.tickets and the plugin acme-tickets share the variable name RAGENTS__ACME_TICKETS__<KEY>/);
  assert.throws(() => configurationTargets(["ragents.host"], {}), /The host section and the plugin ragents\.host share the variable name RAGENTS__HOST__<KEY>/);
});

test("an unknown plugin names the nearest valid spelling, a missing separator too", () => {
  assert.throws(() => configurationTargets(known, { RAGENTS__LSP_ROSLIN__ROSLYN_SOLUTION_PREFERRED: "x" }),
    /RAGENTS__LSP_ROSLIN__ROSLYN_SOLUTION_PREFERRED names no known plugin; did you mean RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED\?/);
  assert.throws(() => configurationTargets(known, { RAGENTS__ACME_TICKETS_TICKETS_URL: "x" }), /did you mean RAGENTS__ACME_TICKETS__TICKETS_URL\?/);
  assert.throws(() => configurationTargets(known, { ragents__acme_tickets__TICKETS_URL: "x" }), /did you mean RAGENTS__ACME_TICKETS__TICKETS_URL\?/);
});

test("the environment overrides one section by its path, and the same key in another plugin stays its own", () => {
  const result = start(`{ "acme.tickets": { LABEL: "Tickets", TICKETS_URL: "https://file.example" }, "acme.archive": { LABEL: "Archive" }, "ragents.lsp-roslyn": { ROSLYN_SOLUTION_ON_START: "on" } }`,
    { RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED: "src/Main.sln", RAGENTS__ACME_TICKETS__TICKETS_URL: "https://environment.example", RAGENTS__HOST__TITLE_MODEL: "small" },
    [["ragents.lsp-roslyn", "ROSLYN_SOLUTION_PREFERRED"], ["ragents.lsp-roslyn", "ROSLYN_SOLUTION_ON_START"], ["acme.tickets", "TICKETS_URL"], ["acme.tickets", "LABEL"], ["acme.archive", "LABEL"], ["host", "TITLE_MODEL"]]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.values, ["src/Main.sln", "on", "https://environment.example", "Tickets", "Archive", "small"]);
  assert.match(result.notices, /3 values applied, 1 overridden by the command line or the environment/);
});

test("a variable of an undeclared key aborts and names the nearest key, one of an inactive plugin is only noted", () => {
  assert.match(start("{}", { RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERED: "src/Main.sln" }).error!,
    /names ragents\.lsp-roslyn\.ROSLYN_SOLUTION_PREFERED, which is not declared; did you mean RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED\? Declared are ROSLYN_SOLUTION_PREFERRED, ROSLYN_SOLUTION_ON_START/);
  assert.match(start("{}", { RAGENTS__HOST__TITEL_MODEL: "small" }).error!, /did you mean RAGENTS__HOST__TITLE_MODEL\?/);
  const inactive = start("{}", { RAGENTS__WORKSPACE__ANYTHING: "x" });
  assert.equal(inactive.error, undefined);
  assert.match(inactive.notices, /the environment variable RAGENTS__WORKSPACE__ANYTHING belongs to an inactive plugin and is ignored/);
});

test("the bare name of a declared key aborts, unless the profile reads that variable itself", () => {
  assert.equal(start("{}", { TICKETS_URL: "https://bare.example" }).error,
    "The bare name of a configuration key in the environment overrides nothing: instead of TICKETS_URL set RAGENTS__ACME_TICKETS__TICKETS_URL");
  assert.match(start("{}", { LABEL: "x", TITLE_MODEL: "small" }).error!,
    /instead of TITLE_MODEL set RAGENTS__HOST__TITLE_MODEL; instead of LABEL set RAGENTS__ACME_TICKETS__LABEL or RAGENTS__ACME_ARCHIVE__LABEL/);
  const referenced = start(`{ "acme.tickets": { TICKETS_URL: env("TICKETS_URL") } }`, { TICKETS_URL: "https://bare.example" }, [["acme.tickets", "TICKETS_URL"]]);
  assert.deepEqual([referenced.error, referenced.values], [undefined, ["https://bare.example"]]);
  const overridden = start(`{ "acme.tickets": { TICKETS_URL: env("TICKETS_URL") } }`,
    { TICKETS_URL: "https://bare.example", RAGENTS__ACME_TICKETS__TICKETS_URL: "https://path.example" }, [["acme.tickets", "TICKETS_URL"]]);
  assert.deepEqual(overridden.values, ["https://path.example"]);
});

test("the launch variables of the host act under their bare name, and the path beats it", async () => {
  Object.assign(process.env, { PRODUCT_PROFILE: "demo", PRODUCT_ID: "acme", PRODUCT_TITLE: "Acme" });
  const { hostConfigKeys } = await import("../src/config.ts");
  assert.deepEqual(HOST_LAUNCH_KEYS.filter((key) => !hostConfigKeys.includes(key)), []);
  assert.equal(start(`{ host: { PORT: 4790 } }`, {}).port, "4790");
  assert.equal(start(`{ host: { PORT: 4790 } }`, { PORT: "4791" }).port, "4791");
  assert.deepEqual(((result) => [result.port, result.values])(start(`{ host: { PORT: 4790 } }`, { PORT: "4791", RAGENTS__HOST__PORT: "4792" }, [["host", "PORT"]])), ["4792", ["4792"]]);
  const environment = { RAGENTS__HOST__DATA_DIR: "/home/user/data", DATA_DIR: "/home/user/other", RAGENTS__HOST__PORT: "4792" };
  assert.equal(launchValue("DATA_DIR", environment), "/home/user/data");
  assert.deepEqual(withLaunchValues(environment, { DATA_DIR: "/home/user/chosen" }), { DATA_DIR: "/home/user/chosen", RAGENTS__HOST__PORT: "4792" });
});

test("no configuration variable and no value of a secret reaches a child process that inherits the environment", () => {
  const result = start(`{ "acme.tickets": { LABEL: "Tickets" } }`, { RAGENTS__ACME_TICKETS__TICKETS_PIN: "example-pin", COPY_OF_PIN: "example-pin",
    RAGENTS__ACME_ARCHIVE__LABEL: "Archive", PROJECT_FLAG: "kept" });
  assert.equal(result.error, undefined);
  assert.equal(result.child!.PROJECT_FLAG, "kept");
  assert.doesNotMatch(JSON.stringify(result.child), /example-pin|RAGENTS__/);
});

test("--set takes a path whose key follows the last dot, and everything after the first = is the value", () => {
  const parsed = ({ section, key, variable, value }: ReturnType<typeof parseSetting>) => [section, key, variable, value];
  assert.deepEqual(parsed(parseSetting("lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=src/Main.sln")),
    ["lsp-roslyn", "ROSLYN_SOLUTION_PREFERRED", "RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED", "src/Main.sln"]);
  assert.equal(parseSetting("ragents.lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=").variable, "RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED");
  assert.deepEqual(parsed(parseSetting("acme.tickets.TICKETS_URL=https://demo.example/?a=b")),
    ["acme.tickets", "TICKETS_URL", "RAGENTS__ACME_TICKETS__TICKETS_URL", "https://demo.example/?a=b"]);
  assert.equal(parseSetting("host.TITLE_MODEL=").value, "");
  for (const argument of [undefined, "host.PORT", "PORT=4711", ".PORT=4711", "host.=4711"]) assert.throws(() => parseSetting(argument), /--set needs <plugin>\.<KEY>=<value>/);
  assert.throws(() => parseSetting("EXAMPLE_PIN=example-pin"), (error: Error) => !error.message.includes("example-pin"));
  const settings = ["acme.tickets.LABEL=a=b", "host.PORT=4711"].map(parseSetting);
  assert.deepEqual(settingArguments(settings), ["--set", "acme.tickets.LABEL=a=b", "--set", "host.PORT=4711"]);
  assert.throws(() => distinctSettings([...settings, parseSetting("acme.tickets.LABEL=c")], {}), /--set acme\.tickets\.LABEL was given twice/);
  assert.throws(() => distinctSettings(settings, { PORT: 4712 }), /--set host\.PORT and --port name the same value/);
  assert.equal(distinctSettings(settings, { BIND_ADDRESS: "127.0.0.1" }), settings);
});

test("--set beats the environment, which beats the profile file", () => {
  const profile = `{ host: { PORT: 4790 }, "acme.tickets": { LABEL: "file", TICKETS_URL: "file" }, "acme.archive": { LABEL: "file" } }`;
  const result = start(profile, { RAGENTS__ACME_TICKETS__LABEL: "environment", RAGENTS__ACME_TICKETS__TICKETS_URL: "environment", PORT: "4791", RAGENTS__HOST__PORT: "4792" },
    [["acme.tickets", "LABEL"], ["acme.tickets", "TICKETS_URL"], ["acme.archive", "LABEL"], ["host", "PORT"]], ["acme.tickets.LABEL=a=b", "host.PORT=4793"]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.values, ["a=b", "environment", "file", "4793"]);
  assert.equal(result.port, "4793");
});

test("--set fails like a variable and names its own spelling, also for a secret", () => {
  const failure = (...settings: readonly string[]) => start("{}", {}, [], settings).error!;
  assert.match(failure("lsp-roslin.ROSLYN_SOLUTION_PREFERRED=x"), /^--set lsp-roslin\.ROSLYN_SOLUTION_PREFERRED names no known plugin; did you mean --set lsp-roslyn\.ROSLYN_SOLUTION_PREFERRED\?.* known are host, lsp-roslyn, workspace, acme\.tickets, acme\.archive$/);
  assert.match(failure("acme.tickets.TICKET_URL=x"), /^--set acme\.tickets\.TICKET_URL names acme\.tickets\.TICKET_URL, which is not declared; did you mean --set acme\.tickets\.TICKETS_URL\?/);
  assert.equal(failure("acme.tickets.TICKETS_PIN=example-pin"),
    "--set acme.tickets.TICKETS_PIN is a secret and must not appear on the command line, which every process list shows; set RAGENTS__ACME_TICKETS__TICKETS_PIN in the environment");
  assert.match(failure("host.ACCESS_TOKEN=example-token"), /set RAGENTS__HOST__ACCESS_TOKEN in the environment$/);
  assert.match(start("{}", {}, [], ["workspace.ANYTHING=x"]).notices, /--set workspace\.ANYTHING belongs to an inactive plugin and is ignored/);
});

test("the server entry point applies --set before it loads the profile", () => {
  const run = (...args: readonly string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/main.ts", ...args],
    { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf8", timeout: 30_000, env: { ...safeProcessEnvironment(process.env), PRODUCT_PROFILE: "core" } }).stderr;
  assert.match(run("--set", "host.PRODUCT_PROFILE=Not a name"), /PRODUCT_PROFILE is not a valid profile name: Not a name/);
  assert.match(run("--port", "0", "--set", "host.PORT=4711"), /--set host\.PORT and --port name the same value/);
});
