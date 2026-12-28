import type { LaunchedBrowser } from "@ragents/browser/launch";
import { browserOperations } from "@ragents/browser/operations";
import { BrowserPages } from "@ragents/browser/pages";
import type { WorkspaceExecutorMachine, WorkspaceExecutorModule, WorkspaceModuleFactory } from "@ragents/workspace-executor";
import { launchChromium } from "./playwright.js";
import { browserInsecureHosts, browserWording } from "./settings.js";

const BROWSER_TIMEOUT_MS = 15_000;

type Operation = WorkspaceExecutorModule["operations"][string];

export interface BrowserModuleOptions {
  /** Starts a run's browser; if omitted, Chrome via playwright-core from this machine's host. */
  launch?: (runId: string, visible: boolean) => Promise<LaunchedBrowser>;
  timeoutMs?: number;
  checkTimeoutMs?: number;
}

/** A run's browser on this machine: page, actions, checks and screenshots; the caller holds evidence and storage. */
export const browserModule = (machine: WorkspaceExecutorMachine, options: BrowserModuleOptions = {}): WorkspaceModuleFactory => (host) => {
  const timeoutMs = options.timeoutMs ?? BROWSER_TIMEOUT_MS;
  const pages = new BrowserPages({
    wording: browserWording,
    launch: options.launch ?? (async (runId, visible) => {
      const context = await host.contextFor(runId);
      return launchChromium(machine, context.hostRoot, runId, timeoutMs, context.browserNetwork === undefined ? undefined : async () => {
        const policy = (await host.contextFor(runId)).browserNetwork;
        if (policy === undefined) throw new Error("The restricted browser has no network policy.");
        return policy;
      }, context.env, context, visible);
    }),
    contextOptions: async (runId) => (await host.contextFor(runId)).browserNetwork === undefined ? {} : { serviceWorkers: "block" },
    insecureHosts: browserInsecureHosts,
    timeoutMs,
    checkTimeoutMs: options.checkTimeoutMs ?? Math.min(5_000, timeoutMs),
  });
  const operations = browserOperations(pages, (message) => machine.operationError("browser-input-invalid", message, 400));
  return {
    operations: Object.fromEntries(Object.entries(operations).map(([name, run]): [string, Operation] =>
      [name, ({ runId, input, signal }) => run({ owner: runId, input, signal })])),
    stopRun: (runId) => pages.close(runId),
    shutdown: () => pages.shutdown(),
  };
};
