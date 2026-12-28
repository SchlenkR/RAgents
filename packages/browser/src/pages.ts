import type { BrowserContext, BrowserContextOptions, Locator, Page } from "playwright-core";
import { acceptListedCertificates, certificateFailure, type InsecureHosts } from "./certificates.js";
import { BROWSER_MAIN_WINDOW, BROWSER_MAX_WINDOWS, BROWSER_POSITION_RANGE } from "./contract.js";
import { BrowserFilm } from "./film.js";
import type {
  BrowserAct,
  BrowserCheck,
  BrowserCheckResult,
  BrowserDragging,
  BrowserMeasurement,
  BrowserNetworkState,
  BrowserOpening,
  BrowserPageState,
  BrowserPictures,
  BrowserPoint,
  BrowserRegion,
  BrowserSnapshot,
  BrowserStep,
  BrowserTarget,
  BrowserTyping,
  BrowserVideo,
  BrowserVideoFormat,
  BrowserViewport,
} from "./contract.js";

import type { LaunchedBrowser } from "./launch.js";
import type { BrowserWording } from "./wording.js";

interface BrowserSession {
  readonly owner: string;
  readonly browser: Promise<LaunchedBrowser>;
  readonly visible: boolean;
  readonly windows: Map<string, BrowserWindow>;
  queue: Promise<void>;
  closed: boolean;
}

/** A page with a context of its own, so every window has its own cookies like a different user. */
interface BrowserWindow {
  readonly name: string;
  readonly viewport: BrowserViewport;
  readonly disconnectable: boolean;
  context?: BrowserContext;
  page?: Page;
  film?: BrowserFilm;
  setOnline?: (online: boolean) => Promise<void>;
  offline: boolean;
  checked: boolean;
  errors: string[];
  /** Addresses whose failed request is already reported; HTTP status, console and network report the same cause only once. */
  failedRequests: Set<string>;
  screenshots: string[];
  matchedTargets: Set<string>;
  deniedCertificates: Set<string>;
}

export interface BrowserPagesOptions {
  wording: BrowserWording;
  launch: (owner: string, visible: boolean) => Promise<LaunchedBrowser>;
  contextOptions?: (owner: string) => Promise<BrowserContextOptions>;
  insecureHosts?: () => InsecureHosts;
  timeoutMs: number;
  checkTimeoutMs: number;
}

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
const endedError = (): Error => new Error("The browser service of this executor has ended.");
const maxSnapshotLength = 40_000;
const maxActionSnapshotLength = 2_000;
/** Drag libraries start only after several movements of the pointer. */
const dragSteps = 10;
/** How Chromium's console names a connection that failed because the window is offline. */
const connectionFailure = /net::ERR_|WebSocket connection to/;
const targetKey = (target: BrowserTarget): string => JSON.stringify([target.frame, target.role, target.name, target.label, target.text, target.testId, target.css]);
const concise = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 300);
const reportedErrors = (errors: readonly string[]): string[] => [
  ...errors.slice(0, 5).map(concise),
  ...(errors.length > 5 ? [`${errors.length - 5} more page errors`] : []),
];

const conciseFailure = (error: unknown): Error => {
  const message = errorText(error);
  if (!/Timeout|strict mode violation/.test(message)) return error instanceof Error ? error : new Error(message);
  const lines = message.split("\n").map((line) => line.trim());
  if (message.includes("strict mode violation")) return new Error("Target matches several elements. Choose target.nth (0-based), first: true, or a more specific text or role/name target.");
  const cause = lines.findLast((line) => /not visible|not enabled|not editable|intercepts pointer/.test(line))
    ?? lines.findLast((line) => /waiting for|waiting until/.test(line));
  return new Error(`Timed out: ${concise(cause ?? lines[0]!)}. Check that the target exists and is visible and operable.`, { cause: error });
};

const targetFailure = async (error: unknown, locator: Locator): Promise<never> => {
  if (!errorText(error).includes("strict mode violation")) throw conciseFailure(error);
  const candidates = await locator.evaluateAll((elements) => elements.slice(0, 5).map((element, index) => {
    const name = element.getAttribute("aria-label") || element.textContent || element.getAttribute("title") || "";
    return `[${index}] ${element.getAttribute("role") || element.tagName.toLowerCase()} "${name.replace(/\s+/g, " ").trim().slice(0, 80)}"`;
  })).catch(() => []);
  throw new Error(`Target matches several elements${candidates.length ? `: ${candidates.join("; ")}` : ""}.\nChoose target.nth (0-based), first: true, or a more specific text or role/name target.`, { cause: error });
};

export const browserLocator = (page: Page, target: BrowserTarget): Locator => {
  const selectors = [target.role, target.label, target.text, target.testId, target.css].filter((value) => value !== undefined);
  if (selectors.length !== 1 || (target.name !== undefined && target.role === undefined)) {
    throw new Error("A browser target needs exactly one of role (optional name), label, text, testId or css.");
  }
  if (target.nth !== undefined && target.first) throw new Error("A browser target uses either nth or first, not both.");
  const root = target.frame ? page.frameLocator(target.frame) : page;
  const base = target.role ? root.getByRole(target.role as Parameters<Page["getByRole"]>[0], { name: target.name, exact: true })
    : target.label ? root.getByLabel(target.label, { exact: true })
      : target.text ? root.getByText(target.text, { exact: true })
        : target.testId ? root.getByTestId(target.testId)
          : root.locator(target.css!);
  return target.first ? base.first() : target.nth !== undefined ? base.nth(target.nth) : base;
};

/** One browser per owner on this machine with a page per window; the actions of an owner run one after another. */
export class BrowserPages {
  readonly #options: BrowserPagesOptions;
  readonly #sessions = new Map<string, BrowserSession>();
  readonly #closing = new Map<string, Promise<void>>();
  #shutDown = false;

  constructor(options: BrowserPagesOptions) {
    this.#options = options;
  }

  /**
   * Opens the window if it is not open yet. A differing `visible` restarts the browser with all its windows,
   * `disconnectable` reopens only this window if it is not disconnectable yet.
   */
  async navigate(owner: string, url: string, viewport: BrowserViewport, signal?: AbortSignal, opening: BrowserOpening = {}, window = BROWSER_MAIN_WINDOW): Promise<BrowserStep<BrowserSnapshot>> {
    if (this.#shutDown) throw endedError();
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error(`${this.#options.wording.navigate} needs an HTTP or HTTPS address.`);
    signal?.throwIfAborted();
    await this.#closing.get(owner);
    signal?.throwIfAborted();
    if (this.#shutDown) throw endedError();
    const open = this.#sessions.get(owner);
    if (open?.closed) throw new Error(`The previous browser has not been cleaned up. Call ${this.#options.wording.close} before starting another browser.`);
    if (open && opening.visible !== undefined && opening.visible !== open.visible) {
      await this.close(owner);
      signal?.throwIfAborted();
      if (this.#shutDown) throw endedError();
    }
    const session = this.#sessions.get(owner) ?? this.#start(owner, opening.visible ?? false);
    return this.#enqueue(session, signal, async () => {
      const current = session.windows.get(window);
      if (current && opening.disconnectable && !current.disconnectable) await this.#closeWindow(session, current);
      const target = session.windows.get(window) ?? this.#openWindow(session, window, viewport, opening.disconnectable ?? false);
      return this.#onPage(session, target, signal, async (page) => {
        this.#resetEvidence(target);
        target.deniedCertificates.clear();
        await target.film?.release();
        const response = await page.goto(parsed.href, { waitUntil: "domcontentloaded" }).catch((error: unknown) => {
          const denied = errorText(error).includes("net::ERR_CERT_") ? parsed.hostname
            : errorText(error).includes("net::ERR_ABORTED") ? [...target.deniedCertificates].at(-1) : undefined;
          throw denied === undefined ? error : certificateFailure(denied, this.#options.wording, error);
        });
        if (response && !response.ok()) throw new Error(`Browser navigation failed: HTTP ${response.status()} (${page.url()}).`);
        return this.#snapshot(target, page);
      });
    });
  }

  snapshot(owner: string, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#perform(owner, window, signal, (target, page) => this.#snapshot(target, page));
  }

  resize(owner: string, viewport: BrowserViewport, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#pageAction(owner, window, signal, (page) => page.setViewportSize(viewport));
  }

  click(owner: string, target: BrowserTarget, clickCount: number, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#action(owner, window, target, signal, (locator) => locator.click({ clickCount }));
  }

  drag(owner: string, { startTarget, endTarget, endPosition }: BrowserDragging, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#pageAction(owner, window, signal, async (page, open) => {
      const start = await this.#target(open, page, startTarget);
      const end = await this.#target(open, page, endTarget);
      await start.dragTo(end, { steps: dragSteps, ...(endPosition ? { targetPosition: endPosition } : {}) })
        .catch(async (error: unknown) => targetFailure(error, await start.count() > 1 ? start : end));
    });
  }

  type(owner: string, target: BrowserTarget, typing: BrowserTyping, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#action(owner, window, target, signal, async (locator) => {
      if (typing.slowly) {
        await locator.selectText();
        await locator.pressSequentially(typing.text);
      } else await locator.fill(typing.text);
      if (typing.submit) await locator.press("Enter");
    });
  }

  selectOption(owner: string, target: BrowserTarget, values: readonly string[], signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#action(owner, window, target, signal, (locator) => locator.selectOption([...values]));
  }

  /** Without a target the key goes to the focused element. */
  pressKey(owner: string, target: BrowserTarget | undefined, key: string, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return target
      ? this.#action(owner, window, target, signal, (locator) => locator.press(key))
      : this.#pageAction(owner, window, signal, (page) => page.keyboard.press(key));
  }

  /** Offline ends the HTTP and WebSocket connections of the window, including open event streams. */
  setNetworkState(owner: string, state: BrowserNetworkState, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#pageAction(owner, window, signal, async (_page, open) => {
      if (!open.setOnline) {
        throw new Error(`This window cannot go offline. Open it with ${this.#options.wording.navigate} and disconnectable: true; an open window is reopened and loses its cookies and sign-ins.`);
      }
      const offline = state === "offline";
      if (offline) open.offline = true;
      await open.setOnline(!offline);
      open.offline = offline;
    });
  }

  /** Mouse and keyboard at positions instead of elements, answered with pictures of what happened. */
  operate(owner: string, act: BrowserAct, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserPictures>> {
    return this.#perform(owner, window, signal, async (open, page) => {
      open.checked = false;
      open.screenshots = [];
      return this.#film(open, page).operate(act.target ? { ...act, at: await this.#centerOf(open, page, act.target) } : act);
    });
  }

  compare(owner: string, time: number, against: number | undefined, region: BrowserRegion | undefined, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserPictures>> {
    return this.#perform(owner, window, signal, (open, page) => this.#film(open, page).compare(time, against, region));
  }

  saveVideo(owner: string, format: BrowserVideoFormat, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserVideo>> {
    return this.#perform(owner, window, signal, (open, page) => this.#film(open, page).saveVideo(format));
  }

  check(owner: string, input: BrowserCheck, signal?: AbortSignal, window?: string): Promise<BrowserStep<BrowserCheckResult>> {
    const { check, snapshot } = this.#options.wording;
    return this.#perform(owner, window, signal, async (open, page) => {
      open.checked = false;
      if (!input.target && input.text === undefined && input.url === undefined && input.noErrors !== true) {
        throw new Error(`${check} needs at least target, text, url or noErrors: true.`);
      }
      if (input.count !== undefined && (!input.target || input.target.nth !== undefined || input.target.first)) {
        throw new Error(`count in ${check} needs a target without nth or first and counts its visible matches.`);
      }
      if (input.frame !== undefined && (!input.text || input.target)) {
        throw new Error(`frame in ${check} requires text without target; use target.frame with a target.`);
      }
      if (input.measure === true && (!input.target || input.count !== undefined)) {
        throw new Error(`measure in ${check} needs a target without count.`);
      }
      const timeout = this.#options.checkTimeoutMs;
      const assertions: string[] = [];
      const warnings: string[] = [];
      let measurement: BrowserMeasurement | undefined;
      if (input.target && input.count !== undefined) {
        const matches = browserLocator(page, input.target);
        const key = targetKey(input.target);
        if (await matches.count() > 0) open.matchedTargets.add(key);
        else if (input.count > 0) throw new Error(`0 matches for ${concise(JSON.stringify(input.target))}`);
        const visible = (input.text === undefined ? matches : matches.filter({ hasText: input.text })).filter({ visible: true });
        const found = await this.#waitForCount(visible, input.count, timeout, async () => {
          if (await matches.count() > 0) open.matchedTargets.add(key);
        });
        if (found !== input.count) throw new Error(`Expected ${input.count} visible matches, found ${found}.`);
        assertions.push("Visible match count matches");
        if (input.count === 0 && !open.matchedTargets.has(key)) {
          warnings.push("The target has never matched any elements on this page. count: 0 may reflect a wrong selector; verify it with a positive check.");
        }
      } else if (input.target) {
        const matches = await this.#target(open, page, input.target);
        const locator = input.text === undefined ? matches : matches.filter({ hasText: input.text });
        await locator.waitFor({ state: "visible", timeout }).catch(async (error: unknown) => {
          if (input.text !== undefined && !errorText(error).includes("strict mode violation")) throw new Error("Expected text is missing in the target. Check its text or narrow the target.", { cause: error });
          return targetFailure(error, locator);
        });
        assertions.push(input.text === undefined ? "Target is visible" : "Target text is visible");
        if (input.measure === true) {
          const box = await locator.boundingBox({ timeout });
          if (!box) throw new Error("Cannot measure the target: it is no longer visible.");
          const widths = await locator.evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }), undefined, { timeout });
          measurement = { box, ...widths, overflowX: Math.max(0, widths.scrollWidth - widths.clientWidth) };
        }
      } else if (input.text !== undefined) {
        const root = input.frame ? page.frameLocator(input.frame) : page;
        const matches = root.getByText(input.text, { exact: false });
        if (await matches.count() === 0) throw new Error(`0 matches for ${concise(JSON.stringify({ text: input.text, ...(input.frame ? { frame: input.frame } : {}) }))}`);
        const locator = matches.filter({ visible: true }).first();
        await locator.waitFor({ state: "visible", timeout });
        assertions.push("Visible text found");
      }
      if (input.url !== undefined) {
        await page.waitForURL(input.url, { timeout });
        assertions.push("Address matches");
      }
      if (input.noErrors === true) {
        if (open.errors.length > 0) throw new Error(`Browser errors: ${concise(open.errors[0]!)}${open.errors.length > 1 ? ` (${open.errors.length} captured)` : ""}. Use ${snapshot} to inspect page errors.`);
        assertions.push("No captured browser or network errors since the navigation");
      }
      open.checked = true;
      return { url: page.url(), assertions, errors: reportedErrors(open.errors),
        ...(warnings.length ? { warnings } : {}), ...(measurement ? { measurement } : {}) };
    });
  }

  /** Captures the page as PNG and returns it Base64-encoded; the page remembers `id` as the current screenshot. */
  takeScreenshot(owner: string, id: string, fullPage: boolean, signal?: AbortSignal, window?: string): Promise<BrowserStep<string>> {
    return this.#perform(owner, window, signal, async (open, page) => {
      const image = await page.screenshot({ fullPage, type: "png", timeout: this.#options.timeoutMs });
      open.screenshots.push(id);
      return image.toString("base64");
    });
  }

  /** The page state without waiting for running actions; `null` without an open page. */
  state(owner: string, window = BROWSER_MAIN_WINDOW): BrowserPageState | null {
    const session = this.#sessions.get(owner);
    const open = session?.closed ? undefined : session?.windows.get(window);
    return open?.page ? this.#stateOf(open, open.page) : null;
  }

  /** Closes one window; the browser ends with its last one unless further work is already waiting. */
  async closeWindow(owner: string, window: string): Promise<void> {
    const session = this.#sessions.get(owner);
    if (!session || session.closed) return this.close(owner);
    const closing = this.#enqueue(session, undefined, async () => {
      const open = session.windows.get(window);
      if (open) await this.#closeWindow(session, open);
    });
    const last = session.queue;
    await closing;
    if (session.windows.size === 0 && session.queue === last && this.#sessions.get(owner) === session) await this.close(owner);
  }

  close(owner: string): Promise<void> {
    const pending = this.#closing.get(owner);
    if (pending) return pending;
    const session = this.#sessions.get(owner);
    if (!session) return Promise.resolve();
    session.closed = true;
    const closing = (async () => {
      const browser = await session.browser.catch(() => undefined);
      if (browser) await browser.close();
      await session.queue;
      await Promise.all([...session.windows.values()].map((open) => open.film?.dispose()));
      if (this.#sessions.get(owner) === session) this.#sessions.delete(owner);
    })().finally(() => { this.#closing.delete(owner); });
    this.#closing.set(owner, closing);
    return closing;
  }

  /** Closes every browser; afterwards none starts anymore because nobody would close it. */
  async shutdown(): Promise<void> {
    this.#shutDown = true;
    const results = await Promise.allSettled([...new Set([...this.#sessions.keys(), ...this.#closing.keys()])].map((owner) => this.close(owner)));
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  #start(owner: string, visible: boolean): BrowserSession {
    const session: BrowserSession = {
      owner,
      browser: this.#launch(owner, visible),
      visible,
      windows: new Map(),
      queue: Promise.resolve(),
      closed: false,
    };
    this.#sessions.set(owner, session);
    void session.browser.catch(() => {
      session.closed = true;
      if (this.#sessions.get(owner) === session) this.#sessions.delete(owner);
    });
    return session;
  }

  #openWindow(session: BrowserSession, name: string, viewport: BrowserViewport, disconnectable: boolean): BrowserWindow {
    if (session.windows.size >= BROWSER_MAX_WINDOWS) {
      throw new Error(`A ${this.#options.wording.owner} has at most ${BROWSER_MAX_WINDOWS} browser windows. Open windows: ${[...session.windows.keys()].join(", ")}. Close one with ${this.#options.wording.close} and window.`);
    }
    const open: BrowserWindow = {
      name, viewport, disconnectable, offline: false, checked: false,
      errors: [], failedRequests: new Set(), screenshots: [], matchedTargets: new Set(), deniedCertificates: new Set(),
    };
    session.windows.set(name, open);
    return open;
  }

  async #closeWindow(session: BrowserSession, open: BrowserWindow): Promise<void> {
    await open.context?.close();
    await open.film?.dispose();
    if (session.windows.get(open.name) === open) session.windows.delete(open.name);
  }

  async #launch(owner: string, visible: boolean): Promise<LaunchedBrowser> {
    return this.#options.launch(owner, visible);
  }

  async #waitForCount(locator: Locator, expected: number, timeout: number, observe: () => Promise<void>): Promise<number> {
    const deadline = Date.now() + timeout;
    await observe();
    let found = await locator.count();
    while (found !== expected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await observe();
      found = await locator.count();
    }
    return found;
  }

  /** The drawing page has its own context: tabs share a window, and a second tab changes the size of the filmed one. */
  #film(open: BrowserWindow, page: Page): BrowserFilm {
    return open.film ??= new BrowserFilm(page, async () => (await open.context!.browser()!.newContext()).newPage(), this.#options.wording);
  }

  #resetEvidence(open: BrowserWindow): void {
    open.checked = false;
    open.screenshots = [];
    open.errors = [];
    open.failedRequests = new Set();
    open.matchedTargets = new Set();
  }

  async #page(session: BrowserSession, open: BrowserWindow): Promise<Page> {
    if (session.closed) throw new Error("The browser was closed.");
    if (open.page) return open.page;
    const browser = await session.browser;
    if (session.closed) throw new Error("The browser was closed.");
    const insecureHosts = this.#options.insecureHosts?.() ?? { all: false, patterns: [] };
    const options = {
      ...await this.#options.contextOptions?.(session.owner),
      viewport: open.viewport,
      ...(insecureHosts.all ? { ignoreHTTPSErrors: true } : {}),
    };
    if (open.disconnectable) {
      const { context, setOnline } = await browser.openDisconnectable(options);
      open.context = context;
      open.setOnline = setOnline;
    } else {
      open.context = await browser.newContext(options);
    }
    const { context } = open;
    context.setDefaultTimeout(this.#options.timeoutMs);
    context.setDefaultNavigationTimeout(this.#options.timeoutMs);
    const page = await context.newPage();
    const addError = (text: string) => {
      open.errors.push(text.slice(0, 2000));
      if (open.errors.length > 100) open.errors.shift();
    };
    const addRequestError = (url: string, text: string) => {
      if (open.offline || open.failedRequests.has(url)) return;
      open.failedRequests.add(url);
      addError(text);
    };
    await acceptListedCertificates(page, insecureHosts, (host) => {
      open.deniedCertificates.add(host);
      addError(`Certificate: ${host} is not trusted.`);
    });
    page.on("console", (message) => {
      if (message.type() !== "error" || (open.offline && connectionFailure.test(message.text()))) return;
      const source = message.text().startsWith("Failed to load resource") ? message.location().url : "";
      if (source) addRequestError(source, `Console: ${message.text()} (${source})`);
      else addError(`Console: ${message.text()}`);
    });
    page.on("pageerror", (error) => addError(`JavaScript: ${error.message}`));
    page.on("requestfailed", (request) => addRequestError(request.url(), `Network: ${request.method()} ${request.url()} ${request.failure()?.errorText}`));
    page.on("response", (response) => { if (response.status() >= 400) addRequestError(response.url(), `HTTP ${response.status()}: ${response.url()}`); });
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) this.#resetEvidence(open); });
    page.on("popup", (popup) => {
      addError(`The application opened a new window: ${popup.url()}. Popups are not operated.`);
      void popup.close().catch((error) => addError(`Closing window: ${errorText(error)}`));
    });
    open.page = page;
    return page;
  }

  #perform<T>(owner: string, window = BROWSER_MAIN_WINDOW, signal: AbortSignal | undefined, action: (open: BrowserWindow, page: Page) => Promise<T>): Promise<BrowserStep<T>> {
    if (this.#shutDown) return Promise.reject(endedError());
    const session = this.#sessions.get(owner);
    if (!session || session.closed) return Promise.reject(new Error(`No browser is open for this ${this.#options.wording.owner}. Call ${this.#options.wording.navigate} first.`));
    return this.#enqueue(session, signal, async () => {
      const open = session.windows.get(window);
      if (!open) {
        const names = [...session.windows.keys()].join(", ") || "none";
        throw new Error(`No browser window "${window}" is open. Open windows: ${names}. Call ${this.#options.wording.navigate} with this window first.`);
      }
      return this.#onPage(session, open, signal, (page) => action(open, page));
    });
  }

  /** The abort of a running action closes the whole browser, because Playwright cannot take an action back. */
  #enqueue<T>(session: BrowserSession, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    const pending = session.queue.then(async () => {
      signal?.throwIfAborted();
      const abort = () => { void this.close(session.owner).catch((error) => console.error("Browser stop failed:", errorText(error))); };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        return await work();
      } catch (error) {
        throw conciseFailure(error);
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    });
    session.queue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async #onPage<T>(session: BrowserSession, open: BrowserWindow, signal: AbortSignal | undefined, action: (page: Page) => Promise<T>): Promise<BrowserStep<T>> {
    const page = await this.#page(session, open).catch(async (error: unknown) => {
      if (!session.closed) await this.#closeWindow(session, open);
      throw error;
    });
    signal?.throwIfAborted();
    const result = await action(page);
    signal?.throwIfAborted();
    if (session.closed) throw new Error("The browser was closed.");
    return { result, page: this.#stateOf(open, page) };
  }

  #action(owner: string, window: string | undefined, target: BrowserTarget, signal: AbortSignal | undefined, action: (locator: Locator) => Promise<unknown>): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#pageAction(owner, window, signal, async (page, open) => {
      const locator = await this.#target(open, page, target);
      return action(locator).catch((error) => targetFailure(error, locator));
    });
  }

  async #target(open: BrowserWindow, page: Page, target: BrowserTarget): Promise<Locator> {
    const locator = browserLocator(page, target);
    if (await locator.count() === 0) throw new Error(`0 matches for ${concise(JSON.stringify(target))}`);
    open.matchedTargets.add(targetKey(target));
    return locator;
  }

  /** The middle of an element as a position on the page. */
  async #centerOf(open: BrowserWindow, page: Page, target: BrowserTarget): Promise<BrowserPoint> {
    const locator = await this.#target(open, page, target);
    await locator.scrollIntoViewIfNeeded().catch((error: unknown) => targetFailure(error, locator));
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${concise(JSON.stringify(target))} is not visible`);
    const { width, height } = page.viewportSize()!;
    return [(box.x + box.width / 2) / width * BROWSER_POSITION_RANGE, (box.y + box.height / 2) / height * BROWSER_POSITION_RANGE];
  }

  #pageAction(owner: string, window: string | undefined, signal: AbortSignal | undefined, action: (page: Page, open: BrowserWindow) => Promise<unknown>): Promise<BrowserStep<BrowserSnapshot>> {
    return this.#perform(owner, window, signal, async (open, page) => {
      open.checked = false;
      open.screenshots = [];
      await action(page, open);
      return this.#snapshot(open, page, true);
    });
  }

  #stateOf(open: BrowserWindow, page: Page): BrowserPageState {
    return { url: page.url(), checked: open.checked, errors: [...open.errors], screenshots: [...open.screenshots] };
  }

  async #snapshot(open: BrowserWindow, page: Page, afterAction = false): Promise<BrowserSnapshot> {
    const full = await page.locator("body").ariaSnapshot({ mode: "ai", timeout: this.#options.timeoutMs });
    const snapshot = afterAction
      ? full.split("\n").slice(0, 40).map((line) => line.slice(0, 300)).join("\n").slice(0, maxActionSnapshotLength)
      : full.slice(0, maxSnapshotLength);
    return { url: page.url(), title: await page.title(), snapshot,
      truncated: snapshot !== full, errors: reportedErrors(open.errors) };
  }
}
