import { insecureHostsOf, type InsecureHosts } from "@ragents/browser/certificates";
import { chromiumSandboxOf } from "@ragents/browser/launch";
import type { BrowserWording } from "@ragents/browser/wording";

/** On a server the host sets the variables from the profile section ragents.browser, on a workstation they come from its environment. */
export const BROWSER_EXECUTABLE_VARIABLE = "RAGENTS__BROWSER__BROWSER_EXECUTABLE_PATH";
export const BROWSER_CHROMIUM_SANDBOX_VARIABLE = "RAGENTS__BROWSER__BROWSER_CHROMIUM_SANDBOX";
export const BROWSER_INSECURE_HOSTS_VARIABLE = "RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS";

export const browserWording: BrowserWording = {
  owner: "run",
  navigate: "browser_navigate",
  snapshot: "browser_snapshot",
  check: "browser_check",
  operate: "browser_operate",
  shownOperate: "browser_operate call with show: true",
  close: "browser_close",
  executableVariable: BROWSER_EXECUTABLE_VARIABLE,
  executable: "A workspace fetches Chromium with pnpm provision --workspace, a server with pnpm provision <profile>; "
    + "an existing Chrome is named on a server by BROWSER_EXECUTABLE_PATH in the profile section ragents.browser, "
    + `on a workspace by ${BROWSER_EXECUTABLE_VARIABLE} in its environment.`,
  sandboxVariable: BROWSER_CHROMIUM_SANDBOX_VARIABLE,
  sandboxName: "BROWSER_CHROMIUM_SANDBOX",
  sandboxValues: `true or false in the profile section ragents.browser and "1" or "0" as ${BROWSER_CHROMIUM_SANDBOX_VARIABLE} in an environment`,
  sandboxSetting: `a server takes it from the profile section ragents.browser, a workstation as ${BROWSER_CHROMIUM_SANDBOX_VARIABLE}=0 from its own environment.`,
  insecureHostsVariable: BROWSER_INSECURE_HOSTS_VARIABLE,
  insecureHostsName: "BROWSER_INSECURE_HOSTS",
  insecureHostsSetting: `a server takes it from the profile section ragents.browser, a workstation as JSON in ${BROWSER_INSECURE_HOSTS_VARIABLE} from its own environment.`,
  insecureHostsPlace: `in the profile section ragents.browser, on a workstation as ${BROWSER_INSECURE_HOSTS_VARIABLE} in its environment`,
};

export const browserInsecureHosts = (environment?: NodeJS.ProcessEnv): InsecureHosts => insecureHostsOf(browserWording, environment);

export const chromiumSandbox = (environment?: NodeJS.ProcessEnv): boolean => chromiumSandboxOf(browserWording, environment);
