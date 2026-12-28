import { serviceToken } from "@ragents/engine";
import type { BrowserOpening, BrowserSnapshot } from "@ragents/browser/contract";

export type { BrowserOpening, BrowserSnapshot, BrowserTarget } from "@ragents/browser/contract";

export interface BrowserEvidence {
  checkedAt?: string;
  url?: string;
  screenshots: { name: string; url: string }[];
  currentScreenshots: { name: string; url: string }[];
  errors: string[];
}

/** Which window an operation works on, the main one if omitted, and who triggers it: for a tool call its id, plus the abort signal. */
export interface BrowserCallOptions {
  window?: string;
  signal?: AbortSignal;
  toolCallId?: string;
}

export interface BrowserRuntime {
  navigate: (runId: string, url: string, options?: BrowserCallOptions, opening?: BrowserOpening) => Promise<BrowserSnapshot>;
  /** The evidence of the window used last. */
  evidence: (runId: string) => BrowserEvidence;
}

export const browserRuntimeToken = serviceToken<BrowserRuntime>("ragents.browser.runtime");
