import { insecureHostsOf, type InsecureHosts } from "@ragents/browser/certificates";
import { BROWSER_EXECUTABLE_VARIABLE } from "@ragents/browser/contract";
import { chromiumSandboxOf } from "@ragents/browser/launch";
import type { BrowserWording } from "@ragents/browser/wording";

/** On a server the profile section ragents.browser sets the variables, on a workstation its environment. */
export const browserWording: BrowserWording = {
  owner: "run",
  navigate: "browser_navigate",
  snapshot: "browser_snapshot",
  check: "browser_check",
  operate: "browser_operate",
  shownOperate: "browser_operate call with show: true",
  close: "browser_close",
  executable: "A workspace fetches Chromium with pnpm provision --workspace, a server with pnpm provision <profile>; "
    + `${BROWSER_EXECUTABLE_VARIABLE} names an existing Chrome, on a server in the profile section ragents.browser, `
    + "on a workspace in its environment.",
  sandboxValues: "true or false in the profile section ragents.browser and \"1\" or \"0\" in an environment",
  sandboxSetting: "a server takes it from the profile section ragents.browser, a workstation as \"0\" from its own environment.",
  insecureHostsSetting: "a server takes it from the profile section ragents.browser, a workstation as JSON from its own environment.",
  insecureHostsPlace: "in the profile section ragents.browser, on a workstation in its environment",
};

export const browserInsecureHosts = (environment?: NodeJS.ProcessEnv): InsecureHosts => insecureHostsOf(browserWording, environment);

export const chromiumSandbox = (environment?: NodeJS.ProcessEnv): boolean => chromiumSandboxOf(browserWording, environment);
