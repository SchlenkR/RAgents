import { access, constants } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import {
  hostPackageFolder,
  provisionGap,
  provisionReady,
  type PluginProvision,
} from "@ragents/host/plugin-support/provision.js";
import { BROWSER_EXECUTABLE_VARIABLE } from "@ragents/browser/contract";
import { headlessShellPath, type PlaywrightBundle } from "@ragents/browser/headless-shell";
import { installChromium } from "@ragents/browser/install";

const executable = async (file: string): Promise<boolean> => access(file, constants.X_OK).then(() => true, () => false);

const playwrightCli = (): string => path.join(hostPackageFolder("playwright-core"), "cli.js");

/** Strict access on macOS starts the headless shell, everything else the full Chromium. */
const bundledBrowsers = async (): Promise<readonly string[]> => {
  if (process.platform !== "darwin") return [chromium.executablePath()];
  const bundle = await import(pathToFileURL(path.join(hostPackageFolder("playwright-core"), "lib", "coreBundle.js")).href) as PlaywrightBundle;
  return [chromium.executablePath(), headlessShellPath(bundle)];
};

// Playwright manages its browser cache itself; the plugin's tool folder stays empty.
export const createBrowserProvision = (): PluginProvision => ({
  check: async () => {
    const configured = process.env[BROWSER_EXECUTABLE_VARIABLE];
    if (configured) {
      return await executable(configured)
        ? provisionReady
        : provisionGap("browser", `${BROWSER_EXECUTABLE_VARIABLE} names ${configured}; there is no executable browser there`, false);
    }
    const found = await Promise.all((await bundledBrowsers()).map(async (file) => ({ file, present: await executable(file) })));
    const missing = found.find((entry) => !entry.present)?.file;
    return missing === undefined
      ? provisionReady
      : provisionGap("chromium", `Chromium is missing at ${missing}; either set ${BROWSER_EXECUTABLE_VARIABLE} to an existing Chrome `
        + "(on a server in the profile section ragents.browser, on a workspace in its environment) or let "
        + "provisioning download the browser", true);
  },
  apply: async (_target, log) => {
    const state = await createBrowserProvision().check("");
    if (state.kind === "ready") return;
    if (!state.installable) throw new Error(state.instruction);
    log("Downloading Chromium for playwright-core");
    await installChromium(playwrightCli(), log);
  },
});

export const provision = createBrowserProvision();
