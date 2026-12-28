import {
  BROWSER_ACTS,
  BROWSER_MAIN_WINDOW,
  BROWSER_MAX_CLICK_COUNT,
  BROWSER_MAX_PICTURE_RATE,
  BROWSER_MAX_WAIT_SECONDS,
  BROWSER_MAX_WHEEL_NOTCHES,
  BROWSER_MAX_WINDOW_NAME,
  BROWSER_MIN_PICTURE_RATE,
  BROWSER_OPERATIONS,
  BROWSER_POSITION_RANGE,
  type BrowserAct,
  type BrowserActKind,
  type BrowserCheck,
  type BrowserDragging,
  type BrowserLook,
  type BrowserNetworkState,
  type BrowserPoint,
  type BrowserPosition,
  type BrowserRegion,
  type BrowserTarget,
  type BrowserTyping,
  type BrowserVideoFormat,
  type BrowserViewport,
} from "./contract.js";
import type { BrowserPages } from "./pages.js";

export interface BrowserCall {
  readonly owner: string;
  readonly input: unknown;
  readonly signal?: AbortSignal;
}

type BrowserOperation = typeof BROWSER_OPERATIONS[keyof typeof BROWSER_OPERATIONS];

/** Every operation by name with its input as it arrives from outside; `invalid` makes the error for an input that does not fit. */
export const browserOperations = (pages: BrowserPages, invalid: (message: string) => Error): Readonly<Record<BrowserOperation, (call: BrowserCall) => Promise<unknown>>> => {
  const fieldsOf = (input: unknown): Readonly<Record<string, unknown>> => {
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw invalid("The input of a browser operation is an object");
    return input as Readonly<Record<string, unknown>>;
  };
  const textOf = (input: unknown, key: string): string => {
    const value = fieldsOf(input)[key];
    if (typeof value !== "string") throw invalid(`The browser operation needs ${key} as text`);
    return value;
  };
  const flagOf = (input: unknown, key: string): boolean => {
    const value = fieldsOf(input)[key];
    if (value !== undefined && typeof value !== "boolean") throw invalid(`The browser operation needs ${key} as true or false`);
    return value === true;
  };
  const targetOf = (input: unknown, key = "target"): BrowserTarget => {
    const value = fieldsOf(input)[key];
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(`The browser operation needs ${key}`);
    return value as BrowserTarget;
  };
  const windowOf = (input: unknown): string => {
    const value = input === null ? undefined : fieldsOf(input).window;
    if (value === undefined) return BROWSER_MAIN_WINDOW;
    if (typeof value !== "string" || value === "" || value.length > BROWSER_MAX_WINDOW_NAME) {
      throw invalid(`The browser operation needs window as a name of 1 to ${BROWSER_MAX_WINDOW_NAME} characters`);
    }
    return value;
  };
  const positionOf = (input: unknown): BrowserPosition | undefined => {
    const value = fieldsOf(input).endPosition;
    if (value === undefined) return undefined;
    const { x, y } = fieldsOf(value);
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0) || !(y >= 0)) throw invalid("endPosition needs x and y as numbers from 0");
    return { x, y };
  };
  const draggingOf = (input: unknown): BrowserDragging => {
    const endPosition = positionOf(input);
    return { startTarget: targetOf(input, "startTarget"), endTarget: targetOf(input, "endTarget"), ...(endPosition ? { endPosition } : {}) };
  };
  const networkStateOf = (input: unknown): BrowserNetworkState => {
    const { state } = fieldsOf(input);
    if (state !== "online" && state !== "offline") throw invalid("The browser operation needs state as online or offline");
    return state;
  };
  const optionalTargetOf = (input: unknown): BrowserTarget | undefined => fieldsOf(input).target === undefined ? undefined : targetOf(input);
  const clickCountOf = (input: unknown): number => {
    const value = fieldsOf(input).clickCount;
    if (value === undefined) return 1;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > BROWSER_MAX_CLICK_COUNT) {
      throw invalid(`The browser operation needs clickCount as an integer from 1 to ${BROWSER_MAX_CLICK_COUNT}`);
    }
    return value;
  };
  const optionalFlagOf = (input: unknown, key: string): boolean | undefined => fieldsOf(input)[key] === undefined ? undefined : flagOf(input, key);
  const typingOf = (input: unknown): BrowserTyping => ({ text: textOf(input, "text"), submit: flagOf(input, "submit"), slowly: flagOf(input, "slowly") });
  const valuesOf = (input: unknown): string[] => {
    const value = fieldsOf(input).values;
    if (!Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string")) throw invalid("The browser operation needs values as a non-empty list of texts");
    return value as string[];
  };
  const viewportOf = (input: unknown): BrowserViewport => {
    const { width, height } = fieldsOf(input);
    if (typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw invalid("A viewport needs width and height as positive integers");
    }
    return { width, height };
  };
  const numberOf = (input: unknown, key: string, from: number, to: number): number => {
    const value = fieldsOf(input)[key];
    if (typeof value !== "number" || !(value >= from && value <= to)) throw invalid(`The browser operation needs ${key} as a number from ${from} to ${to}`);
    return value;
  };
  const positionsOf = (input: unknown, key: string, length: number): readonly number[] => {
    const value = fieldsOf(input)[key];
    if (!Array.isArray(value) || value.length !== length || value.some((entry) => typeof entry !== "number" || !(entry >= 0 && entry <= BROWSER_POSITION_RANGE))) {
      throw invalid(`The browser operation needs ${key} as ${length} numbers from 0 to ${BROWSER_POSITION_RANGE}`);
    }
    return value as number[];
  };
  const pointOf = (input: unknown): BrowserPoint => positionsOf(input, "at", 2) as unknown as BrowserPoint;
  const regionOf = (input: unknown): BrowserRegion | undefined => {
    if (fieldsOf(input).region === undefined) return undefined;
    const region = positionsOf(input, "region", 4) as unknown as BrowserRegion;
    if (region[2] <= region[0] || region[3] <= region[1]) throw invalid("region needs left, top, right and bottom with right > left and bottom > top");
    return region;
  };
  const lookOf = (input: unknown): BrowserLook | undefined => {
    const { look } = fieldsOf(input);
    if (look === undefined) return undefined;
    const region = regionOf(look);
    return { perSecond: numberOf(look, "perSecond", BROWSER_MIN_PICTURE_RATE, BROWSER_MAX_PICTURE_RATE), ...(region ? { region } : {}) };
  };
  const filledOf = (input: unknown, key: string): string => {
    const value = textOf(input, key);
    if (value === "") throw invalid(`The browser operation needs ${key} as non-empty text`);
    return value;
  };
  const wheelOf = (input: unknown): number => {
    const amount = numberOf(input, "amount", -BROWSER_MAX_WHEEL_NOTCHES, BROWSER_MAX_WHEEL_NOTCHES);
    if (!Number.isInteger(amount) || amount === 0) throw invalid("amount needs a whole number of wheel notches other than 0");
    return amount;
  };
  const placeOf = (input: unknown): Pick<BrowserAct, "at" | "target"> => {
    const target = optionalTargetOf(input);
    if (target === undefined) return { at: pointOf(input) };
    if (fieldsOf(input).at !== undefined) throw invalid("The browser operation needs either at or target, not both");
    return { target };
  };
  const optionalPlaceOf = (input: unknown): Pick<BrowserAct, "at" | "target"> =>
    fieldsOf(input).at === undefined && fieldsOf(input).target === undefined ? {} : placeOf(input);
  const actDetails: Readonly<Record<BrowserActKind, (input: unknown) => Partial<BrowserAct>>> = {
    click: placeOf,
    double_click: placeOf,
    hover: placeOf,
    press: placeOf,
    move: placeOf,
    release: optionalPlaceOf,
    wheel: (input) => ({ ...optionalPlaceOf(input), amount: wheelOf(input) }),
    type: (input) => ({ text: filledOf(input, "text") }),
    key: (input) => ({ key: filledOf(input, "key") }),
    wait: (input) => ({ seconds: numberOf(input, "seconds", 0, BROWSER_MAX_WAIT_SECONDS) }),
  };
  const actOf = (input: unknown): BrowserAct => {
    const kind = BROWSER_ACTS.find((entry) => entry === fieldsOf(input).do);
    if (kind === undefined) throw invalid(`The browser operation needs do as one of ${BROWSER_ACTS.join(", ")}`);
    const look = lookOf(input);
    const show = flagOf(input, "show");
    return { do: kind, caption: show ? filledOf(input, "caption") : "", show, ...actDetails[kind](input), ...(look ? { look } : {}) };
  };
  const videoFormatOf = (input: unknown): BrowserVideoFormat => {
    const { format } = fieldsOf(input);
    if (format !== "mp4" && format !== "webm") throw invalid("The browser operation needs format as mp4 or webm");
    return format;
  };
  return {
    [BROWSER_OPERATIONS.navigate]: ({ owner, input, signal }) =>
      pages.navigate(owner, textOf(input, "url"), viewportOf(fieldsOf(input).viewport), signal,
        { visible: optionalFlagOf(input, "visible"), disconnectable: optionalFlagOf(input, "disconnectable") }, windowOf(input)),
    [BROWSER_OPERATIONS.snapshot]: ({ owner, input, signal }) => pages.snapshot(owner, signal, windowOf(input)),
    [BROWSER_OPERATIONS.resize]: ({ owner, input, signal }) => pages.resize(owner, viewportOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.click]: ({ owner, input, signal }) => pages.click(owner, targetOf(input), clickCountOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.drag]: ({ owner, input, signal }) => pages.drag(owner, draggingOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.type]: ({ owner, input, signal }) => pages.type(owner, targetOf(input), typingOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.selectOption]: ({ owner, input, signal }) => pages.selectOption(owner, targetOf(input), valuesOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.pressKey]: ({ owner, input, signal }) => pages.pressKey(owner, optionalTargetOf(input), textOf(input, "key"), signal, windowOf(input)),
    [BROWSER_OPERATIONS.check]: ({ owner, input, signal }) => pages.check(owner, fieldsOf(input) as BrowserCheck, signal, windowOf(input)),
    [BROWSER_OPERATIONS.takeScreenshot]: ({ owner, input, signal }) =>
      pages.takeScreenshot(owner, textOf(input, "id"), flagOf(input, "fullPage"), signal, windowOf(input)),
    [BROWSER_OPERATIONS.setNetworkState]: ({ owner, input, signal }) => pages.setNetworkState(owner, networkStateOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.operate]: ({ owner, input, signal }) => pages.operate(owner, actOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.compare]: ({ owner, input, signal }) =>
      pages.compare(owner, numberOf(input, "time", 0, Number.MAX_SAFE_INTEGER), fieldsOf(input).against === undefined ? undefined : numberOf(input, "against", 0, Number.MAX_SAFE_INTEGER), regionOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.saveVideo]: ({ owner, input, signal }) => pages.saveVideo(owner, videoFormatOf(input), signal, windowOf(input)),
    [BROWSER_OPERATIONS.state]: async ({ owner, input }) => pages.state(owner, windowOf(input)),
    [BROWSER_OPERATIONS.close]: async ({ owner, input }) => {
      await (input === null ? pages.close(owner) : pages.closeWindow(owner, windowOf(input)));
      return null;
    },
  };
};
