import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "../publish-version.ts";
import { packageManagerInvocation } from "../release/package-manager.ts";
import { HEADLESS_PACKAGE_NAME, PACKAGE_NAME } from "./build-package.ts";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface NpmResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type NpmRunner = (args: readonly string[], options: { cwd: string }) => NpmResult;

/** An error message is one line; npm's output is therefore moved onto one. */
export const oneLine = (text: string): string => text.split("\n").map((line) => line.trim()).filter(Boolean).join("; ");

export const runNpm: NpmRunner = (args, options) => {
  const invocation = packageManagerInvocation("npm", args);
  const result = spawnSync(invocation.command, [...invocation.args], {
    cwd: options.cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw new Error(`npm ${args[0]} could not be started: ${result.error.message}`);
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

/** Runs npm in the terminal, so its browser confirmation can ask; the session lives only in the given file. */
export const runNpmInTerminal = (args: readonly string[], options: { cwd: string; userconfig: string }): number => {
  const invocation = packageManagerInvocation("npm", [...args, "--auth-type", "web", "--userconfig", options.userconfig]);
  const result = spawnSync(invocation.command, [...invocation.args], { cwd: options.cwd, stdio: "inherit" });
  if (result.error) throw new Error(`npm ${args[0]} could not be started: ${result.error.message}`);
  return result.status ?? 1;
};

/** The versions already on npm; a package unknown there is the empty list, not an error. */
export const publishedVersions = (name: string, npm: NpmRunner): readonly string[] => {
  const result = npm(["view", name, "versions", "--json"], { cwd: repositoryRoot });
  if (result.status !== 0) {
    if (/E404|404 Not Found/.test(`${result.stdout}\n${result.stderr}`)) return [];
    throw new Error(`npm view ${name} versions ended with code ${result.status}: ${oneLine(result.stderr)}`);
  }
  const parsed = JSON.parse(result.stdout.trim() || "[]") as string | readonly string[];
  return typeof parsed === "string" ? [parsed] : parsed;
};

/** The highest version on npm; a package unknown there has none. */
export const latestPublishedVersion = (npm: NpmRunner = runNpm, name = PACKAGE_NAME): string | undefined =>
  [...publishedVersions(name, npm)].sort(compareVersions).at(-1);

export interface PublishPlan {
  readonly name: string;
  readonly version: string;
  readonly hostVersion: string;
}

/** What must be right before a publish: the built manifest and a version that does not yet exist on npm. */
export const publishPlan = (manifest: Record<string, unknown>, published: readonly string[], version: string): PublishPlan => {
  const { name } = manifest as { name?: unknown };
  const access = (manifest.publishConfig as { access?: unknown } | undefined)?.access;
  const { hostVersion, headless } = (manifest.ragents ?? {}) as { hostVersion?: unknown; headless?: unknown };
  const expected = headless === true ? HEADLESS_PACKAGE_NAME : PACKAGE_NAME;
  if (name !== expected) throw new Error(`The built package is named ${String(name)}, but ${expected} is published`);
  if (access !== "public") throw new Error(`${name} has a scope and needs publishConfig.access "public", not ${JSON.stringify(access)}`);
  if (!/^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/.test(version)) {
    throw new Error(`The version ${JSON.stringify(version)} is not a version; it is the version in the root package.json`);
  }
  if (manifest.version !== version) throw new Error(`The built package version ${String(manifest.version)} does not match the release ${version}`);
  if (typeof hostVersion !== "string" || !/^[0-9a-f]{40}$/.test(hostVersion)) {
    throw new Error("The package lacks ragents.hostVersion as a full Git commit; it is built only from a checkout");
  }
  if (typeof headless !== "boolean") throw new Error("Missing or invalid ragents.headless in the package manifest. Rebuild both hosts.");
  if (published.includes(version)) {
    throw new Error(`${name}@${version} is already on npm (there: ${published.join(", ")}); `
      + "raise version in the root package.json and rebuild");
  }
  return { name: expected, version, hostVersion };
};

const main = async (): Promise<void> => {
  const { main } = await import("../release/publish-release.ts");
  await main();
};

const moduleUrl: string | undefined = import.meta.url;
if (moduleUrl && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(moduleUrl)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
