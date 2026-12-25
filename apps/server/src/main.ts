import "./host-resolution.js";
import { applySettings, configuredAnonymousUser, configuredUsers, distinctSettings, launchValue, loadConfigFile, missingEnvironmentOf, parseSetting, reportMissingEnvironment, setLaunchValue, type ConfigurationSetting } from "./config-file.js";

const startupFailure = (error: unknown): never => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.constructor !== Error && missingEnvironmentOf(error) === undefined) console.error(error.stack ?? message);
  console.error(`\nRAgents does not start: ${message}`);
  reportMissingEnvironment(error, (line) => console.error(line));
  process.exit(1);
};

const parseArguments = (argv: readonly string[]) => {
  let stdio = false;
  let noWeb = false;
  let port: number | undefined;
  let bindAddress: string | undefined;
  const settings: ConfigurationSetting[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--stdio") { stdio = true; continue; }
    if (argument === "--no-web") { noWeb = true; continue; }
    if (argument === "--port") {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error(`--port needs an integer from 0 to 65535, not ${argv[index + 1]}`);
      port = value;
      index += 1;
      continue;
    }
    if (argument === "--bind-address") {
      bindAddress = argv[index + 1];
      if (bindAddress === undefined) throw new Error("--bind-address needs an address");
      index += 1;
      continue;
    }
    if (argument === "--set") {
      settings.push(parseSetting(argv[index + 1]));
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${argument} (allowed: --stdio, --no-web, --port <n>, --bind-address <address>, --set <plugin>.<KEY>=<value>)`);
  }
  return { stdio, noWeb, port, bindAddress, settings: distinctSettings(settings, { PORT: port, BIND_ADDRESS: bindAddress }) };
};

try {
  const arguments_ = parseArguments(process.argv.slice(2));
  applySettings(arguments_.settings);
  if (!launchValue("PRODUCT_PROFILE")) {
    throw new Error(
      "PRODUCT_PROFILE is not set. scripts/start.sh <profile> sets the profile; "
      + "for pnpm start, run export PRODUCT_PROFILE=<profile> first.",
    );
  }
  if (arguments_.port !== undefined) setLaunchValue("PORT", String(arguments_.port));
  if (arguments_.bindAddress !== undefined) setLaunchValue("BIND_ADDRESS", arguments_.bindAddress);
  if (arguments_.stdio) process.env.RAGENTS_STDIO = "1";
  if (arguments_.stdio && arguments_.port === undefined) process.env.RAGENTS_NO_HTTP = "1";
  if (arguments_.noWeb) process.env.RAGENTS_NO_WEB = "1";
  // The profile itself can request a private port, so reserve stdout until its port is known.
  const { log, info } = console;
  console.log = console.info = console.error.bind(console);
  await loadConfigFile();
  const { assertServerPortAvailable, assertDataDirectoryIsolated, ownedByApplication } = await import("./startup.js");
  const { config } = await import("./config.js");
  if (config.port !== 0 && process.env.RAGENTS_ANNOUNCE !== "1" && process.env.RAGENTS_STDIO !== "1") {
    console.log = log;
    console.info = info;
  }
  if (config.port === 0) {
    process.env.RAGENTS_ANNOUNCE = "1";
    if (!process.env.ACCESS_TOKEN && !configuredUsers() && !configuredAnonymousUser()) process.env.ACCESS_TOKEN = globalThis.crypto.randomUUID().replaceAll("-", "");
  } else if (process.env.RAGENTS_NO_HTTP !== "1") {
    await assertServerPortAvailable(config.port, config.bindAddress);
  }
  if (!ownedByApplication()) await assertDataDirectoryIsolated(config.dataDir);
  await import("./server.js");
} catch (error) {
  startupFailure(error);
}
