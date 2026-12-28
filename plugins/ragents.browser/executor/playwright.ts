import { realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { BROWSER_EXECUTABLE_VARIABLE } from "@ragents/browser/contract";
import { headlessShellPath, type PlaywrightBundle } from "@ragents/browser/headless-shell";
import { browserExecutable, executableFile, startChromium, type BrowserIsolation, type LaunchedBrowser, type Playwright } from "@ragents/browser/launch";
import type { BrowserNetworkPolicy } from "@ragents/browser/network";
import type { WorkspaceExecutorMachine, WorkspaceProcessContext } from "@ragents/workspace-executor";
import { browserWording } from "./settings.js";

/** playwright-core lives in the node_modules of this machine's host and is loaded only on call, never with the contribution. */
export const hostPlaywright = async (machine: WorkspaceExecutorMachine, hostRoot: string | undefined): Promise<Playwright> => {
  const loaded = await import(pathToFileURL(machine.hostPackageFile(hostRoot, "playwright-core")).href) as { default: Playwright };
  return loaded.default;
};

/** A browser application crashes without the macOS window server, which strict access does not reach; the headless shell opens no windows. */
export const windowlessExecutable = async (machine: WorkspaceExecutorMachine, hostRoot: string | undefined, environment: NodeJS.ProcessEnv = process.env): Promise<string> => {
  const configured = environment[BROWSER_EXECUTABLE_VARIABLE];
  if (configured) {
    const executable = await executableFile(configured, true, browserWording);
    if (!(await realpath(executable)).includes(".app/Contents/")) return executable;
    throw new Error(`${BROWSER_EXECUTABLE_VARIABLE} names the browser application ${configured}, which needs the macOS window server; runs with strict access do not reach it. `
      + `Remove ${BROWSER_EXECUTABLE_VARIABLE} from this workstation's environment to use the provisioned Chromium headless shell, or switch the run to Auto or Full access.`);
  }
  const loaded = await import(pathToFileURL(machine.hostPackageFile(hostRoot, "playwright-core/lib/coreBundle")).href) as PlaywrightBundle;
  return executableFile(headlessShellPath(loaded), false, browserWording);
};

/** An isolated run starts its browser inside the process sandbox of the run. */
const isolationOf = (machine: WorkspaceExecutorMachine, context: WorkspaceProcessContext | undefined): BrowserIsolation | undefined => {
  if (context?.externalAgentEnvironment === undefined || context.sandbox === undefined) return undefined;
  const { home, root, logDirectory, sandbox } = context;
  return { home, root, logDirectory, wrap: (launch) => sandbox.wrap(launch), stopProcessGroup: machine.stopProcessGroup };
};

/** Starts Chrome with this machine's environment and the run's marker so the process view can attribute it; headless unless `visible`. */
export const launchChromium = async (
  machine: WorkspaceExecutorMachine,
  hostRoot: string | undefined,
  runId: string,
  timeoutMs: number,
  networkPolicy?: () => Promise<BrowserNetworkPolicy>,
  environment: NodeJS.ProcessEnv = machine.processEnvironment(runId),
  processContext?: WorkspaceProcessContext,
  visible = false,
): Promise<LaunchedBrowser> => {
  const playwright = await hostPlaywright(machine, hostRoot);
  const isolation = isolationOf(machine, processContext);
  if (visible && isolation) throw new Error("The isolated workstation browser cannot show a window. Switch the run to Auto or Full access, or call browser_navigate without visible.");
  const executablePath = isolation && process.platform === "darwin" ? await windowlessExecutable(machine, hostRoot) : await browserExecutable(playwright, browserWording);
  return startChromium({
    playwright, executablePath, environment, timeoutMs, visible,
    wording: browserWording,
    ...(networkPolicy ? { networkPolicy } : {}),
    ...(isolation ? { isolation } : {}),
  });
};
