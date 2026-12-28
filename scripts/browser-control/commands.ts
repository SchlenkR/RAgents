import { writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  BROWSER_ACTS,
  BROWSER_OPERATIONS,
  DEFAULT_VIEWPORT,
  type BrowserCheckResult,
  type BrowserPictures,
  type BrowserSnapshot,
  type BrowserVideo,
} from "../../packages/browser/src/contract.ts";
import { pictureNotes } from "../../packages/browser/src/notes.ts";
import { folderOf, type Reply, type Request } from "./session.ts";

type Kind = "text" | "number" | "numbers" | "flag";
type Values = Readonly<Record<string, unknown>>;

interface Call {
  readonly name: string;
  readonly words: readonly string[];
  readonly values: Values;
  /** The folder the command was called in. */
  readonly directory: string;
}

export interface Command {
  readonly usage: string;
  readonly about: string;
  /** How many words follow the command, at least and at most. */
  readonly words: readonly [number, number];
  readonly options: Readonly<Record<string, Kind>>;
  readonly operation: Request["operation"];
  readonly input: (call: Call) => object;
  readonly show: (reply: Reply, call: Call) => Promise<readonly string[]> | readonly string[];
}

const targetOptions = { role: "text", name: "text", label: "text", text: "text", testId: "text", css: "text", frame: "text", nth: "number", first: "flag" } as const;
const { text: _text, ...checkedTargetOptions } = targetOptions;
const prefixed = (prefix: string): Readonly<Record<string, Kind>> =>
  Object.fromEntries(Object.entries(targetOptions).map(([key, kind]) => [prefix + key[0]!.toUpperCase() + key.slice(1), kind]));

const targetOf = (values: Values, prefix = ""): object | undefined => {
  const keyOf = (key: string): string => prefix === "" ? key : prefix + key[0]!.toUpperCase() + key.slice(1);
  const found = Object.keys(targetOptions).flatMap((key) => values[keyOf(key)] === undefined ? [] : [[key, values[keyOf(key)]] as const]);
  return found.length === 0 ? undefined : Object.fromEntries(found);
};

/** Without the fields that were not given. */
const given = (fields: Values): object => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

const showPage = ({ result }: Reply): readonly string[] => {
  const { url, title, snapshot, truncated, errors } = result as BrowserSnapshot;
  return [`${title} - ${url}`, ...errors.map((error) => `Page error: ${error}`), snapshot, ...truncated ? ["Shortened; the command snapshot shows more."] : []];
};

const showPictures = async ({ result, page }: Reply, { name }: Call): Promise<readonly string[]> => {
  const { pictures, ...state } = result as BrowserPictures;
  const stamp = new Date().toISOString().slice(11, 23).replaceAll(/[:.]/g, "-");
  const files = await Promise.all(pictures.map(async ({ label, data }, index) => {
    const file = path.join(folderOf(name), `${stamp}-${index + 1}.jpg`);
    await writeFile(file, data, "base64");
    return `${file} - ${label}`;
  }));
  return [...pictureNotes(state, page?.errors ?? []), ...files];
};

const fileOf = ({ words, directory }: Call): string => path.resolve(directory, words[0]!);

const regionHelp = "[--region <left>,<top>,<right>,<bottom>]";

export const commands: Readonly<Record<string, Command>> = {
  open: {
    usage: "open <address> [--width <px>] [--height <px>] [--visible] [--disconnectable]",
    about: `Open a new browser under this name, ${DEFAULT_VIEWPORT.width} x ${DEFAULT_VIEWPORT.height} by default, without a window unless --visible.`,
    words: [1, 1],
    options: { width: "number", height: "number", visible: "flag", disconnectable: "flag" },
    operation: BROWSER_OPERATIONS.navigate,
    input: ({ words: [url], values: { width, height, ...opening } }) => ({ url, viewport: { ...DEFAULT_VIEWPORT, ...given({ width, height }) }, ...opening }),
    show: showPage,
  },
  goto: {
    usage: "goto <address>",
    about: "Show another page in the open browser.",
    words: [1, 1],
    options: {},
    operation: BROWSER_OPERATIONS.navigate,
    input: ({ words: [url] }) => ({ url, viewport: DEFAULT_VIEWPORT }),
    show: showPage,
  },
  snapshot: {
    usage: "snapshot",
    about: "Print the whole structure of the page with roles and names, its address and its errors.",
    words: [0, 0],
    options: {},
    operation: BROWSER_OPERATIONS.snapshot,
    input: () => ({}),
    show: showPage,
  },
  act: {
    usage: `act <${BROWSER_ACTS.join("|")}> [--at <x>,<y> | <target>] [--amount <notches>] [--text <text>] [--key <key>] [--seconds <s>] [--caption <sentence>] [--per-second <n>] ${regionHelp}`,
    about: "Do one thing with mouse and keyboard and get pictures of what happened. With --caption it appears in the video.",
    words: [1, 1],
    options: { ...checkedTargetOptions, at: "numbers", amount: "number", text: "text", key: "text", seconds: "number", caption: "text", perSecond: "number", region: "numbers" },
    operation: BROWSER_OPERATIONS.operate,
    input: ({ words, values: { at, amount, text, key, seconds, perSecond, region, caption, ...element } }) => ({
      do: words[0], ...given({ at, target: targetOf(element), amount, text, key, seconds }),
      ...caption === undefined ? {} : { caption, show: true },
      ...perSecond === undefined && region === undefined ? {} : { look: given({ perSecond, region }) },
    }),
    show: showPictures,
  },
  compare: {
    usage: `compare <seconds> [--against <seconds>] ${regionHelp}`,
    about: "Put the page as it was at that time next to the page now, or next to another time.",
    words: [1, 1],
    options: { against: "number", region: "numbers" },
    operation: BROWSER_OPERATIONS.compare,
    input: ({ words, values }) => ({ time: Number(words[0]), ...values }),
    show: showPictures,
  },
  video: {
    usage: "video <file.mp4|file.webm>",
    about: "Save every act with --caption since the last video, its caption below the picture. Takes as long as the video plays.",
    words: [1, 1],
    options: {},
    operation: BROWSER_OPERATIONS.saveVideo,
    input: (call) => ({ format: path.extname(fileOf(call)).slice(1).toLowerCase() }),
    show: async ({ result }, call) => {
      const { data, scenes, seconds } = result as BrowserVideo;
      await writeFile(fileOf(call), data, "base64");
      return [`${fileOf(call)}: ${seconds} seconds, ${scenes} ${scenes === 1 ? "action" : "actions"}`];
    },
  },
  click: {
    usage: "click <target> [--click-count <n>]",
    about: "Click an element.",
    words: [0, 0],
    options: { ...targetOptions, clickCount: "number" },
    operation: BROWSER_OPERATIONS.click,
    input: ({ values }) => given({ target: targetOf(values), clickCount: values.clickCount }),
    show: showPage,
  },
  type: {
    usage: "type <text> <target> [--submit] [--slowly]",
    about: "Replace the content of a field; --submit presses Enter, --slowly types key by key as date and other masked fields need it.",
    words: [1, 1],
    options: { ...targetOptions, submit: "flag", slowly: "flag" },
    operation: BROWSER_OPERATIONS.type,
    input: ({ words: [text], values }) => given({ target: targetOf(values), text, submit: values.submit, slowly: values.slowly }),
    show: showPage,
  },
  select: {
    usage: "select <option>... <target>",
    about: "Select options of a native select element by value or label.",
    words: [1, 50],
    options: targetOptions,
    operation: BROWSER_OPERATIONS.selectOption,
    input: ({ words, values }) => given({ target: targetOf(values), values: words }),
    show: showPage,
  },
  key: {
    usage: "key <key> [<target>]",
    about: "Press a key or chord such as Enter or ControlOrMeta+A.",
    words: [1, 1],
    options: targetOptions,
    operation: BROWSER_OPERATIONS.pressKey,
    input: ({ words: [key], values }) => given({ target: targetOf(values), key }),
    show: showPage,
  },
  drag: {
    usage: "drag --from-<target> --to-<target> [--to-at <x>,<y>]",
    about: "Drag one element onto another, such as --from-role listitem --from-name Draft --to-css .bin; --to-at is in pixels from its corner.",
    words: [0, 0],
    options: { ...prefixed("from"), ...prefixed("to"), toAt: "numbers" },
    operation: BROWSER_OPERATIONS.drag,
    input: ({ values }) => {
      const [x, y] = (values.toAt ?? []) as readonly number[];
      return given({ startTarget: targetOf(values, "from"), endTarget: targetOf(values, "to"), endPosition: values.toAt === undefined ? undefined : { x, y } });
    },
    show: showPage,
  },
  check: {
    usage: "check [<target>] [--text <text>] [--url <address>] [--count <n>] [--measure] [--no-errors]",
    about: "Confirm visible text, an element, the number of matches, the address or the absence of page errors; fails otherwise.",
    words: [0, 0],
    options: { ...checkedTargetOptions, text: "text", url: "text", count: "number", measure: "flag", noErrors: "flag" },
    operation: BROWSER_OPERATIONS.check,
    input: ({ values: { text, url, count, measure, noErrors, frame, ...element } }) => {
      const target = targetOf(element);
      return given({ ...target ? { target: given({ ...target, frame }) } : { frame }, text, url, count, measure, noErrors });
    },
    show: ({ result }) => {
      const { assertions, warnings = [], errors, measurement } = result as BrowserCheckResult;
      return [...assertions, ...measurement ? [JSON.stringify(measurement)] : [], ...warnings, ...errors.map((error) => `Page error: ${error}`)];
    },
  },
  screenshot: {
    usage: "screenshot <file.png> [--full-page]",
    about: "Save the page as a PNG.",
    words: [1, 1],
    options: { fullPage: "flag" },
    operation: BROWSER_OPERATIONS.takeScreenshot,
    input: (call) => ({ id: fileOf(call), ...call.values }),
    show: async ({ result }, call) => {
      await writeFile(fileOf(call), result as string, "base64");
      return [fileOf(call)];
    },
  },
  resize: {
    usage: "resize <width> <height>",
    about: "Change the size of the page in pixels.",
    words: [2, 2],
    options: {},
    operation: BROWSER_OPERATIONS.resize,
    input: ({ words }) => ({ width: Number(words[0]), height: Number(words[1]) }),
    show: showPage,
  },
  network: {
    usage: "network <online|offline>",
    about: "Cut or restore the connections of a browser opened with --disconnectable.",
    words: [1, 1],
    options: {},
    operation: BROWSER_OPERATIONS.setNetworkState,
    input: ({ words: [state] }) => ({ state }),
    show: showPage,
  },
  close: {
    usage: "close",
    about: "Close the browser and delete the pictures of its actions; saved videos and screenshots stay.",
    words: [0, 0],
    options: {},
    operation: BROWSER_OPERATIONS.close,
    input: () => ({}),
    show: (_reply, { name }) => [`Closed ${name}.`],
  },
};

const dashed = (key: string): string => key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const numberOf = (option: string, value: string): number => {
  const number = Number(value);
  if (value.trim() === "" || Number.isNaN(number)) throw new Error(`--${option} needs a number, not "${value}".`);
  return number;
};
const readers: Readonly<Record<Exclude<Kind, "flag">, (option: string, value: string) => unknown>> = {
  text: (_option, value) => value,
  number: numberOf,
  numbers: (option, value) => value.split(",").map((part) => numberOf(option, part)),
};

/** parseArgs takes a value with a leading minus only after an equals sign. */
const withNegativeValues = (args: readonly string[]): string[] => args.reduce<string[]>((joined, argument) =>
  /^-\d/.test(argument) && /^--[^=]+$/.test(joined.at(-1) ?? "") ? [...joined.slice(0, -1), `${joined.at(-1)}=${argument}`] : [...joined, argument], []);

export const parseCommand = (name: string, verb: string, args: readonly string[], directory: string): { command: Command; call: Call } => {
  const command = Object.hasOwn(commands, verb) ? commands[verb]! : undefined;
  if (!command) throw new Error(`Unknown command ${verb}. browser-control help lists the commands.`);
  const { values: raw, positionals: words } = parseArgs({
    args: withNegativeValues(args), allowPositionals: true, strict: true,
    options: Object.fromEntries(Object.entries(command.options).map(([key, kind]) => [dashed(key), { type: kind === "flag" ? "boolean" as const : "string" as const }])),
  });
  const [least, most] = command.words;
  if (words.length < least || words.length > most) throw new Error(`Usage: browser-control <name> ${command.usage}`);
  const values = Object.fromEntries(Object.entries(command.options).flatMap(([key, kind]) => {
    const value = raw[dashed(key)];
    return value === undefined ? [] : [[key, kind === "flag" ? value : readers[kind](dashed(key), value as string)]];
  }));
  return { command, call: { name, words, values, directory } };
};
