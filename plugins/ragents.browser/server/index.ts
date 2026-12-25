import type { RAgentsPlugin } from "@ragents/engine";
import { actorProgramsToken } from "@ragents/host/plugin-support/actor-programs/service.js";
import { boundToTools, handlebarsPrompt } from "@ragents/host/plugin-support/prompt.js";
import { pluginAsset } from "@ragents/host/plugin-support/plugin-folder.js";
import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import type { PluginModule } from "@ragents/host/plugin-support/plugin-module.js";
import { sandboxServicesToken } from "@ragents/host/plugin-support/workspace-sandbox-host.js";
import { documentStoreToken } from "@ragents/host/ragents/document-store.js";
import { hostAddressToken } from "@ragents/host/ragents/host-services.js";
import { browserOrigin } from "@ragents/browser/network";
import { browserInsecureHosts, chromiumSandbox } from "../executor/settings.js";
import { RunBrowser } from "./browser.js";
import { browserRuntimeToken } from "./contract.js";
import { createBrowserFunctions, createBrowserImageContribution } from "./tools.js";
import { createViewSnapshotFunction } from "./view-snapshot.js";

const PLUGIN_ID = "ragents.browser";

/** Browser executable, Chromium's sandbox and accepted certificates belong to the machine; network exceptions belong to the server profile. */
export const browserConfigDescriptors = [
  { key: "BROWSER_EXECUTABLE_PATH", source: "environment" },
  { key: "BROWSER_CHROMIUM_SANDBOX", source: "environment" },
  { key: "BROWSER_INSECURE_HOSTS", source: "environment" },
  { key: "BROWSER_ALLOWED_ORIGINS", source: "profile" },
] as const;

export const browserAllowedOrigins = (configured: string | undefined = declaredEnvironment(PLUGIN_ID, browserConfigDescriptors).optional("BROWSER_ALLOWED_ORIGINS")): readonly string[] => {
  if (configured === undefined) return [];
  const origins: unknown = (() => {
    try { return JSON.parse(configured); }
    catch { throw new Error("BROWSER_ALLOWED_ORIGINS in the ragents.browser section must be a list of HTTP or HTTPS origins."); }
  })();
  if (!Array.isArray(origins) || origins.some((origin) => typeof origin !== "string")) {
    throw new Error("BROWSER_ALLOWED_ORIGINS in the ragents.browser section must be a list of HTTP or HTTPS origins.");
  }
  return [...new Set(origins.map((origin) => browserOrigin(origin)))];
};

const browserPlugin: RAgentsPlugin = {
  manifest: { id: PLUGIN_ID },
  register: (host) => {
    if (!chromiumSandbox()) console.log("Browser checks: Chromium starts without its own sandbox (BROWSER_CHROMIUM_SANDBOX is false)");
    if (browserInsecureHosts().all) console.log("Browser checks: every invalid certificate is accepted (BROWSER_INSECURE_HOSTS contains *)");
    const documents = host.service(documentStoreToken);
    const sandbox = host.service(sandboxServicesToken);
    if (sandbox.registerBrowserOrigins === undefined) throw new Error("The host does not support browser network policies; update the host before loading ragents.browser.");
    const allowedOrigins = browserAllowedOrigins();
    sandbox.registerBrowserOrigins(() => allowedOrigins);
    const browser = new RunBrowser({
      sandbox,
      filesFor: (runId) => documents.directoryFor(runId),
    });
    host.config(...browserConfigDescriptors);
    host.provide(browserRuntimeToken, browser);
    const address = host.service(hostAddressToken);
    host.functions(
      ...createBrowserFunctions(browser),
      createViewSnapshotFunction({ browser, actorPrograms: () => host.optionalService(actorProgramsToken), address }),
    );
    host.prompts(boundToTools(
      { ...handlebarsPrompt("ragents.browser.view-snapshot", 750, pluginAsset("ragents.browser", "view-snapshot.hbs")), delivery: "initial" },
      "actor_view_snapshot",
    ));
    host.agentRuntime(createBrowserImageContribution(browser));
    host.lifecycle({
      id: "ragents.browser.lifecycle",
      prepareSession: ({ runId }) => browser.restore(runId),
      stopSession: ({ runId }) => browser.close(runId),
      afterStopSession: ({ runId }) => browser.close(runId),
      deleteSession: ({ runId }) => browser.delete(runId),
      shutdown: () => browser.shutdown(),
    });
  },
};

export const plugin: PluginModule = { requires: ["ragents.documents"], create: () => browserPlugin };
