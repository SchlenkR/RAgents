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
  operate: "browser.operate",
  compare: "browser.compare",
  saveVideo: "browser.saveVideo",
  state: "browser.state",
  close: "browser.close",
} as const;

/** Names a custom Chrome. */
export const BROWSER_EXECUTABLE_VARIABLE = "BROWSER_EXECUTABLE_PATH";

/** "0" starts Chromium without its own sandbox. */
export const BROWSER_CHROMIUM_SANDBOX_VARIABLE = "BROWSER_CHROMIUM_SANDBOX";

/** Hosts whose invalid certificates the browser accepts, as a JSON list. */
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

/** What a drag moves where; `endPosition` is relative to the top left corner of the end target, its center by default. */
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

/** What a type operation enters: `text` replaces the field content, with `slowly` key by key; `submit` presses Enter afterwards. */
export interface BrowserTyping {
  text: string;
  submit?: boolean;
  slowly?: boolean;
}

export const DEFAULT_VIEWPORT: BrowserViewport = { width: 1920, height: 1080 };

export const BROWSER_MAX_CLICK_COUNT = 3;

export interface BrowserClicking {
  clickCount?: number;
}

/** Positions on the page run from 0 to this value in both directions, so they do not depend on the size of a picture. */
export const BROWSER_POSITION_RANGE = 1000;
export const BROWSER_MAX_WHEEL_NOTCHES = 15;
export const BROWSER_MAX_WAIT_SECONDS = 5;
export const BROWSER_MIN_PICTURE_RATE = 0.5;
export const BROWSER_MAX_PICTURE_RATE = 10;

/** x and y. */
export type BrowserPoint = readonly [number, number];
/** Left, top, right and bottom. */
export type BrowserRegion = readonly [number, number, number, number];

export const BROWSER_ACTS = ["click", "double_click", "hover", "press", "move", "release", "wheel", "type", "key", "wait"] as const;
export type BrowserActKind = typeof BROWSER_ACTS[number];

/** How closely the model looks at one action. */
export interface BrowserLook {
  perSecond: number;
  region?: BrowserRegion;
}

/** One action of a person at mouse and keyboard; `caption` stands below the video while it is `show`n. `target` stands for the position of its center. */
export interface BrowserAct {
  do: BrowserActKind;
  at?: BrowserPoint;
  target?: BrowserTarget;
  amount?: number;
  text?: string;
  key?: string;
  seconds?: number;
  look?: BrowserLook;
  caption: string;
  show: boolean;
}

/** A JPEG, Base64-encoded, with the time it shows. */
export interface BrowserPicture {
  label: string;
  data: string;
}

export interface BrowserPictures {
  pictures: BrowserPicture[];
  held: boolean;
  /** Missing for a comparison. */
  changed?: boolean;
}

export type BrowserVideoFormat = "mp4" | "webm";

export interface BrowserVideo {
  data: string;
  scenes: number;
  seconds: number;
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

/** What a passed check proves; the time is set by whoever holds the evidence. */
export interface BrowserCheckResult {
  url: string;
  assertions: string[];
  errors: string[];
  warnings?: string[];
  measurement?: BrowserMeasurement;
}

/** The page state after an operation; the caller derives its evidence from it. */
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
