import { serviceToken } from "@ragents/engine";
import type { BrowserSnapshot } from "../executor/contract.js";

export type { BrowserSnapshot, BrowserTarget } from "../executor/contract.js";

export interface BrowserEvidence {
  checkedAt?: string;
  url?: string;
  screenshots: { name: string; url: string }[];
  currentScreenshots: { name: string; url: string }[];
  errors: string[];
}

/** Who triggers an operation on the page: for a tool call its id, plus the abort signal. */
export interface BrowserCallOptions {
  signal?: AbortSignal;
  toolCallId?: string;
}

export interface BrowserRuntime {
  navigate: (runId: string, url: string, options?: BrowserCallOptions, visible?: boolean) => Promise<BrowserSnapshot>;
  evidence: (runId: string) => BrowserEvidence;
}

export const browserRuntimeToken = serviceToken<BrowserRuntime>("ragents.browser.runtime");
