export const BROWSER_OPERATIONS = {
  navigate: "browser.navigate",
  snapshot: "browser.snapshot",
  resize: "browser.resize",
  click: "browser.click",
  drag: "browser.drag",
  type: "browser.type",
  selectOption: "browser.selectOption",
  pressKey: "browser.pressKey",
  check: "browser.check",
  takeScreenshot: "browser.takeScreenshot",
  setNetworkState: "browser.setNetworkState",
  state: "browser.state",
  close: "browser.close",
} as const;

/** Names a custom Chrome; on a server the profile section `ragents.browser` sets it, on a workspace its environment. */
export const BROWSER_EXECUTABLE_VARIABLE = "BROWSER_EXECUTABLE_PATH";

/** "0" starts Chromium without its own sandbox; like BROWSER_EXECUTABLE_PATH, a workspace takes it only from its own environment. */
export const BROWSER_CHROMIUM_SANDBOX_VARIABLE = "BROWSER_CHROMIUM_SANDBOX";

/** Hosts whose invalid certificates the browser accepts; like BROWSER_EXECUTABLE_PATH, a workspace takes it only from its own environment. */
export const BROWSER_INSECURE_HOSTS_VARIABLE = "BROWSER_INSECURE_HOSTS";

/** The window an operation without `window` works on. */
export const BROWSER_MAIN_WINDOW = "main";
export const BROWSER_MAX_WINDOWS = 6;
export const BROWSER_MAX_WINDOW_NAME = 40;

export type BrowserNetworkState = "online" | "offline";

/** How a window opens; an omitted value keeps the one of an open window. */
export interface BrowserOpening {
  visible?: boolean;
  disconnectable?: boolean;
}

export interface BrowserPosition {
  x: number;
  y: number;
}

/** What browser_drag moves where; `endPosition` is relative to the top left corner of the end target, its center by default. */
export interface BrowserDragging {
  startTarget: BrowserTarget;
  endTarget: BrowserTarget;
  endPosition?: BrowserPosition;
}

export interface BrowserTarget {
  role?: string;
  name?: string;
  label?: string;
  text?: string;
  testId?: string;
  css?: string;
  frame?: string;
  nth?: number;
  first?: boolean;
}

export interface BrowserViewport {
  width: number;
  height: number;
}

/** What browser_type enters: `text` replaces the field content unless `slowly` types it key by key; `submit` presses Enter afterwards. */
export interface BrowserTyping {
  text: string;
  submit?: boolean;
  slowly?: boolean;
}

export const BROWSER_MAX_CLICK_COUNT = 3;

export interface BrowserClicking {
  clickCount?: number;
}

export interface BrowserSnapshot {
  url: string;
  title: string;
  snapshot: string;
  truncated: boolean;
  errors: string[];
}

export interface BrowserCheck {
  target?: BrowserTarget;
  text?: string;
  frame?: string;
  url?: string;
  count?: number;
  measure?: boolean;
  noErrors?: boolean;
}

export type BrowserMeasurement = {
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  clientWidth: number;
  scrollWidth: number;
  overflowX: number;
};

/** What a passed check proves; the time is set by whoever holds the run's evidence. */
export interface BrowserCheckResult {
  url: string;
  assertions: string[];
  errors: string[];
  warnings?: string[];
  measurement?: BrowserMeasurement;
}

/** The page state after an operation; the caller derives the run's evidence from it. */
export interface BrowserPageState {
  url: string;
  /** A check has passed since the last action or navigation. */
  checked: boolean;
  errors: string[];
  /** The ids of the screenshots since the last action or navigation, as the caller assigned them. */
  screenshots: string[];
}

/** The result of an operation on the page and the state it leaves the page in. */
export interface BrowserStep<T> {
  result: T;
  page: BrowserPageState;
}
