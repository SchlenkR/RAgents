import type { Page } from "playwright-core";
import { BROWSER_INSECURE_HOSTS_VARIABLE } from "./contract.js";
import type { BrowserWording } from "./wording.js";

export interface InsecureHosts {
  readonly all: boolean;
  readonly patterns: readonly string[];
}

const loopback = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])$/;

const hostPattern = (entry: unknown): string | undefined => {
  if (typeof entry !== "string") return undefined;
  if (entry === "*") return entry;
  const wildcard = entry.startsWith("*.");
  const host = wildcard ? entry.slice(2) : entry;
  if (host === "" || /[\s/?#@*]/.test(host) || (!host.startsWith("[") && host.includes(":"))) return undefined;
  try { return `${wildcard ? "*." : ""}${new URL(`https://${host}`).hostname}`; }
  catch { return undefined; }
};

/** Hosts whose invalid certificates the browser accepts besides this machine's own loopback addresses. */
export const insecureHostsOf = (wording: Pick<BrowserWording, "insecureHostsSetting">, environment: NodeJS.ProcessEnv = process.env): InsecureHosts => {
  const configured = environment[BROWSER_INSECURE_HOSTS_VARIABLE];
  if (configured === undefined || configured === "") return { all: false, patterns: [] };
  const invalid = (): Error => new Error(`${BROWSER_INSECURE_HOSTS_VARIABLE} is a list of host names without scheme or port, such as ["test.example.com", "*.example.com"], or ["*"] for every host; `
    + wording.insecureHostsSetting);
  const entries: unknown = (() => {
    try { return JSON.parse(configured); }
    catch { throw invalid(); }
  })();
  if (!Array.isArray(entries)) throw invalid();
  const patterns = entries.map((entry) => {
    const pattern = hostPattern(entry);
    if (pattern === undefined) throw invalid();
    return pattern;
  });
  return { all: patterns.includes("*"), patterns: [...new Set(patterns)].filter((pattern) => pattern !== "*") };
};

export const acceptsInsecureHost = ({ all, patterns }: InsecureHosts, host: string): boolean =>
  all || loopback.test(host) || patterns.some((pattern) => pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern);

/** Chromium has no launch option per host, so the page decides each certificate error; without listed hosts Chromium decides alone. */
export const acceptListedCertificates = async (page: Page, hosts: InsecureHosts, denied: (host: string) => void): Promise<void> => {
  if (hosts.all || hosts.patterns.length === 0) return;
  const session = await page.context().newCDPSession(page);
  session.on("Security.certificateError", ({ eventId, requestURL }) => {
    const { hostname } = new URL(requestURL);
    const accepted = acceptsInsecureHost(hosts, hostname);
    if (!accepted) denied(hostname);
    void session.send("Security.handleCertificateError", { eventId, action: accepted ? "continue" : "cancel" }).catch(() => undefined);
  });
  await session.send("Security.enable");
  await session.send("Security.setOverrideCertificateErrors", { override: true });
};

export const certificateFailure = (host: string, wording: Pick<BrowserWording, "insecureHostsPlace">, cause: unknown): Error => new Error(`The certificate of ${host} is not trusted. `
  + `The person who runs this machine can allow the host with ${BROWSER_INSECURE_HOSTS_VARIABLE} ${wording.insecureHostsPlace}. `
  + "Do not change the certificate trust of this machine.", { cause });
