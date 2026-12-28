import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CDPSession, Page, Request } from "playwright-core";
import {
  BROWSER_POSITION_RANGE,
  type BrowserAct,
  type BrowserPicture,
  type BrowserPictures,
  type BrowserPoint,
  type BrowserRegion,
  type BrowserVideo,
  type BrowserVideoFormat,
} from "./contract.js";
import { filmPage } from "./film-page.js";
import type { BrowserWording } from "./wording.js";

interface Frame {
  readonly time: number;
  readonly file: string;
}

interface Pointer {
  readonly time: number;
  readonly x: number;
  readonly y: number;
  readonly held: boolean;
}

interface Scene {
  readonly caption: string;
  readonly from: number;
  readonly to: number;
}

const minFrameGap = 0.035;
const minLookGap = 0.012;
const settleMs = 400;
/** Charts often draw their new data only some time after it has arrived. */
const quietMs = 900;
const loadingLimitMs = 5_000;
const maxPictures = 4;
const maxCloseUps = 24;
const cellsPerSheet = 16;
/** How finely an action is searched for a look that came and went. */
const detourRate = 10;
const maxDetourSamples = 80;
const maxDetours = 2;
const pictureWidth = 1_600;
const pictureHeight = 1_200;
/** The viewer reads the caption before anything moves and sees the result for a moment. */
const leadSeconds = 0.9;
const tailSeconds = 0.6;
const videoBitsPerSecond = 8_000_000;
/** Stays below what one file operation of the workspace carries. */
const videoBytes = 14 * 1024 * 1024;
const wholePage: BrowserRegion = [0, 0, BROWSER_POSITION_RANGE, BROWSER_POSITION_RANGE];
const videoTypes: Readonly<Record<BrowserVideoFormat, string>> = { mp4: "video/mp4;codecs=avc1.640028", webm: "video/webm;codecs=vp9" };

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const secondsNow = (): number => Date.now() / 1000;
/** Reads width and height from the frame header of a JPEG. */
const sizeOf = (image: Buffer): { width: number; height: number } => {
  let at = 2;
  while (image[at + 1]! < 0xc0 || image[at + 1]! > 0xc2) at += 2 + image.readUInt16BE(at + 2);
  return { width: image.readUInt16BE(at + 7), height: image.readUInt16BE(at + 5) };
};
const ease = (part: number): number => part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;

/** Frames at least `gap` seconds apart and always the last one, thinned evenly to `most`. */
export const pickFrames = <T extends { readonly time: number }>(frames: readonly T[], gap: number, most: number): T[] => {
  const spaced = frames.reduce<T[]>((kept, frame) => kept.length === 0 || frame.time - kept.at(-1)!.time >= gap ? [...kept, frame] : kept, []);
  const last = frames.at(-1);
  const close = last !== undefined && spaced.length > 1 && last.time - spaced.at(-1)!.time < gap / 2;
  const all = last === undefined || spaced.at(-1) === last ? spaced : [...close ? spaced.slice(0, -1) : spaced, last];
  return all.length <= most ? all : Array.from({ length: most }, (_, index) => all[Math.round(index * (all.length - 1) / (most - 1))]!);
};

/** What the page showed at even intervals from `from` to `to`, at most `most` times; a picture stays until the next one. */
export const sampleFrames = <T extends { readonly time: number }>(frames: readonly T[], from: number, to: number, perSecond: number, most: number): T[] => {
  const count = Math.max(1, Math.min(most, Math.floor((to - from) * perSecond) + 1));
  return Array.from({ length: count }, (_, index) => {
    const time = count === 1 ? to : from + index * (to - from) / (count - 1);
    return { ...(frames.findLast((frame) => frame.time <= time) ?? frames[0]!), time };
  });
};

/** Mouse and keyboard on one page, filmed from the browser's own picture stream while an action runs; frames lie on disk. */
export class BrowserFilm {
  readonly #page: Page;
  readonly #openHelper: () => Promise<Page>;
  readonly #wording: Pick<BrowserWording, "operate" | "shownOperate">;
  readonly #loading = new Set<Request>();
  #helper: Promise<Page> | undefined;
  #stream: Promise<CDPSession> | undefined;
  #directory: Promise<string> | undefined;
  #start = secondsNow();
  #frames: Frame[] = [];
  #trail: Pointer[] = [];
  #presses: number[] = [];
  #scenes: Scene[] = [];
  #writing: Promise<void> = Promise.resolve();
  #pending: { time: number; image: Buffer } | undefined;
  #filming = false;
  #frameGap = minFrameGap;
  #shown = "";
  #lastRequest = 0;
  #fileCount = 0;
  #saved = false;

  constructor(page: Page, openHelper: () => Promise<Page>, wording: Pick<BrowserWording, "operate" | "shownOperate">) {
    this.#page = page;
    this.#openHelper = openHelper;
    this.#wording = wording;
    page.on("request", (request) => {
      if (!this.#filming || ["eventsource", "websocket"].includes(request.resourceType())) return;
      this.#loading.add(request);
    });
    const finished = (request: Request) => { if (this.#loading.delete(request)) this.#lastRequest = Date.now(); };
    page.on("requestfinished", finished);
    page.on("requestfailed", finished);
  }

  async operate(act: BrowserAct): Promise<BrowserPictures> {
    if (this.#saved) await this.#reset();
    if (this.#trail.length === 0) this.#follow(await this.#center(), false);
    this.#frameGap = act.look ? minLookGap : minFrameGap;
    await this.#startStream();
    const first = this.#frames.length;
    const from = this.#clock();
    try {
      await wait(50);
      await this.#perform(act);
      if (act.do !== "wait") await this.#settle();
    } finally {
      await this.#stopStream();
    }
    if (this.#frames.length === first) await this.#capture();
    const to = this.#clock();
    if (act.show) this.#scenes.push({ caption: act.caption, from, to });
    return this.#picturesOf(this.#frames.slice(first), from, to, act);
  }

  async compare(time: number, against: number | undefined, region: BrowserRegion = wholePage): Promise<BrowserPictures> {
    const last = this.#frames.at(-1);
    if (!last) throw new Error(`There is no earlier picture to compare with. ${this.#wording.operate} takes them.`);
    const earlier = this.#frameAt(time);
    const other = against === undefined ? await this.#capture() : this.#frameAt(against);
    const cells = [{ frame: earlier, label: `${earlier.time.toFixed(2)} s` }, { frame: other, label: `${against === undefined ? "now, " : ""}${other.time.toFixed(2)} s` }];
    const [same] = await this.#standing([earlier, other], region);
    const moved = against === undefined && !(await this.#standing([last, other], region))[0];
    return {
      held: this.#held,
      pictures: [{
        label: `Left ${cells[0]!.label}, right ${cells[1]!.label}: ${same ? "identical" : "different"} by pixel.${moved ? ` The page changed by itself after ${last.time.toFixed(2)} s, without an action.` : ""}`,
        data: await this.#draw(cells, region, 2, true),
      }],
    };
  }

  /** Plays the shown actions once in real time while the browser encodes them; the next action starts a new film. */
  async saveVideo(format: BrowserVideoFormat): Promise<BrowserVideo> {
    if (this.#scenes.length === 0) throw new Error(`There is nothing to save yet: no ${this.#wording.shownOperate} since the last video.`);
    const mimeType = videoTypes[format];
    if (!await this.#inHelper<boolean>("supports", mimeType)) {
      throw new Error(`This browser cannot encode ${format}. Name a file ending in ${format === "mp4" ? ".webm" : ".mp4"} instead.`);
    }
    const scenes = this.#scenes.map((scene) => this.#timeline(scene));
    const seconds = scenes.reduce((sum, scene) => sum + scene.seconds, 0);
    const { width, height } = this.#viewport();
    const scale = Math.min(1, pictureWidth / width);
    for (const file of new Set(scenes.flatMap((scene) => scene.frames.map((frame) => frame.file)))) {
      await this.#inHelper("addFrame", { file, data: await this.#read(file) });
    }
    const data = await this.#inHelper<string>("encode", { scenes, mimeType, bitsPerSecond: Math.min(videoBitsPerSecond, videoBytes * 8 / seconds), width: 2 * Math.round(width * scale / 2), height: 2 * Math.round(height * scale / 2) });
    this.#saved = true;
    return { data, scenes: scenes.length, seconds: Math.round(seconds) };
  }

  /** A navigation starts without a held button. */
  async release(): Promise<void> {
    if (!this.#held) return;
    await this.#page.mouse.up();
    this.#follow(this.#pointer, false);
  }

  async dispose(): Promise<void> {
    await this.#writing.catch(() => undefined);
    const helper = await this.#helper?.catch(() => undefined);
    if (helper && !helper.isClosed()) await helper.context().close();
    const directory = await this.#directory;
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }

  get #pointer(): Pointer {
    return this.#trail.at(-1)!;
  }

  get #held(): boolean {
    return this.#trail.at(-1)?.held ?? false;
  }

  #clock(): number {
    return secondsNow() - this.#start;
  }

  #viewport(): { width: number; height: number } {
    const size = this.#page.viewportSize();
    if (!size) throw new Error("The browser window has no fixed size.");
    return size;
  }

  async #center(): Promise<{ x: number; y: number }> {
    const { width, height } = this.#viewport();
    await this.#page.mouse.move(width / 2, height / 2);
    return { x: width / 2, y: height / 2 };
  }

  #follow({ x, y }: { x: number; y: number }, held = this.#held): void {
    this.#trail.push({ time: this.#clock(), x, y, held });
  }

  async #reset(): Promise<void> {
    const directory = await this.#directory;
    this.#directory = undefined;
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    const pointer = this.#pointer;
    this.#start = secondsNow();
    this.#frames = [];
    this.#presses = [];
    this.#scenes = [];
    this.#trail = [];
    this.#follow(pointer, pointer.held);
    this.#shown = "";
    this.#saved = false;
  }

  async #perform(act: BrowserAct): Promise<void> {
    const { mouse, keyboard } = this.#page;
    if (act.at !== undefined) await this.#glide(act.at, act.do === "move" && this.#held);
    switch (act.do) {
      case "hover":
      case "move":
        return;
      case "click":
      case "double_click":
        for (let count = 1; count <= (act.do === "click" ? 1 : 2); count += 1) {
          await this.#press(count);
          await wait(70);
          await this.#release(count);
          await wait(50);
        }
        return;
      case "press":
        if (this.#held) throw new Error("The left button is already held. Use move or release.");
        return this.#press(1);
      case "release":
        if (!this.#held) throw new Error("The left button is not held.");
        return this.#release(1);
      case "wheel":
        for (let notch = 0; notch < Math.abs(act.amount!); notch += 1) {
          await mouse.wheel(0, act.amount! > 0 ? -100 : 100);
          await wait(80);
        }
        return;
      case "type":
        return keyboard.type(act.text!, { delay: Math.min(60, 5_000 / act.text!.length) });
      case "key":
        return keyboard.press(act.key!);
      case "wait":
        return wait(act.seconds! * 1000);
    }
  }

  async #press(clickCount: number): Promise<void> {
    if (this.#held) throw new Error("The left button is held. Call release first.");
    await this.#page.mouse.down({ clickCount });
    this.#follow(this.#pointer, true);
    this.#presses.push(this.#clock());
  }

  async #release(clickCount: number): Promise<void> {
    await this.#page.mouse.up({ clickCount });
    this.#follow(this.#pointer, false);
  }

  async #glide([across, down]: BrowserPoint, dragging: boolean): Promise<void> {
    const { width, height } = this.#viewport();
    const start = this.#pointer;
    const end = {
      x: Math.min(width - 1, across / BROWSER_POSITION_RANGE * width),
      y: Math.min(height - 1, down / BROWSER_POSITION_RANGE * height),
    };
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (distance < 1) return;
    const duration = dragging ? Math.min(2_500, Math.max(500, distance * 4)) : Math.min(900, 350 + distance * 0.6);
    const begin = performance.now();
    for (let part = 0; part < 1;) {
      part = Math.min(1, (performance.now() - begin) / duration);
      const point = { x: start.x + (end.x - start.x) * ease(part), y: start.y + (end.y - start.y) * ease(part) };
      await this.#page.mouse.move(point.x, point.y);
      this.#follow(point);
      await wait(12);
    }
    await wait(120);
  }

  /** Waits until what the action started has loaded; a page that keeps loading is shown as it is. */
  async #settle(): Promise<void> {
    await wait(settleMs);
    const deadline = Date.now() + loadingLimitMs;
    while (Date.now() < deadline && (this.#loading.size > 0 || Date.now() - this.#lastRequest < quietMs)) await wait(50);
  }

  async #startStream(): Promise<void> {
    this.#loading.clear();
    this.#lastRequest = 0;
    this.#filming = true;
    const stream = await (this.#stream ??= this.#connect());
    const { width, height } = this.#viewport();
    await stream.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  }

  async #connect(): Promise<CDPSession> {
    const stream = await this.#page.context().newCDPSession(this.#page);
    stream.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      void stream.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
      const image = Buffer.from(data, "base64");
      if (!this.#filming || !this.#fits(image)) return;
      const time = (metadata.timestamp ?? secondsNow()) - this.#start;
      const previous = this.#frames.at(-1);
      this.#pending = undefined;
      if (previous !== undefined && time - previous.time < this.#frameGap) this.#pending = { time, image };
      else this.#keep(time, image);
    });
    return stream;
  }

  async #stopStream(): Promise<void> {
    const stream = await this.#stream;
    await stream?.send("Page.stopScreencast");
    this.#filming = false;
    if (this.#pending) this.#keep(this.#pending.time, this.#pending.image);
    this.#pending = undefined;
    await this.#writing;
  }

  /** Right after a resize the stream still delivers the old window. */
  #fits(image: Buffer): boolean {
    const { width, height } = sizeOf(image);
    const expected = this.#viewport();
    return Math.abs(width - expected.width) <= 1 && Math.abs(height - expected.height) <= 1;
  }

  #keep(time: number, image: Buffer): Frame {
    const name = `${String(this.#fileCount += 1).padStart(6, "0")}.jpg`;
    const directory = this.#directory ??= mkdtemp(path.join(tmpdir(), "ragents-film-"));
    const frame = { time: Math.max(0, time), file: name };
    this.#frames.push(frame);
    this.#writing = this.#writing.then(async () => writeFile(path.join(await directory, name), image));
    return frame;
  }

  async #capture(): Promise<Frame> {
    const image = await this.#page.screenshot({ type: "jpeg", quality: 90, scale: "css" });
    const frame = this.#keep(this.#clock(), image);
    await this.#writing;
    return frame;
  }

  async #read(file: string): Promise<string> {
    return (await readFile(path.join(await this.#directory!, file))).toString("base64");
  }

  async #picturesOf(frames: readonly Frame[], from: number, to: number, { look }: BrowserAct): Promise<BrowserPictures> {
    const before = this.#shown;
    const last = frames.at(-1)!;
    const first = await this.#read(frames[0]!.file);
    this.#shown = await this.#read(last.file);
    const changed = frames.length > 2 || first !== before || first !== this.#shown;
    const detours = await this.#detours(frames, from, to);
    const whole = async (frame: Frame): Promise<BrowserPicture> => ({ label: `${frame.time.toFixed(1)} s`, data: await this.#draw([{ frame, label: "" }], wholePage, 1, false) });
    if (!look) {
      const fresh = first === before && frames.length > 1 ? frames.slice(1) : frames;
      return { changed, held: this.#held, pictures: [...await this.#inOrder(pickFrames(fresh, 0.5, maxPictures), whole), ...detours] };
    }
    const region = look.region ?? wholePage;
    const samples = sampleFrames(frames, from, to, look.perSecond, maxCloseUps);
    const unchanged = [false, ...await this.#standing(samples, region)];
    const standing = unchanged.filter(Boolean).length;
    const closeUps = samples.map((frame, index) => ({ frame, label: `${frame.time.toFixed(2)} s${unchanged[index] ? ", unchanged" : ""}` }));
    const perSheet = closeUps.length <= cellsPerSheet ? closeUps.length : Math.ceil(closeUps.length / 2);
    const sheets = [closeUps.slice(0, perSheet), closeUps.slice(perSheet)].filter((sheet) => sheet.length > 0);
    const series = await this.#inOrder(sheets, async (sheet) => ({
      label: `${sheet[0]!.frame.time.toFixed(2)} s to ${sheet.at(-1)!.frame.time.toFixed(2)} s at even intervals, read row by row; unchanged in ${standing} of ${samples.length}, compared by pixel with the picture before`,
      data: await this.#draw(sheet, region, Math.min(sheet.length, sheet.length <= 4 ? 2 : sheet.length <= 9 ? 3 : 4), true),
    }));
    return { changed, held: this.#held, pictures: [...series, await whole(last), ...detours] };
  }

  /** Before, in between and after in one picture if the page looked different for a while and then returned. */
  async #detours(frames: readonly Frame[], from: number, to: number): Promise<BrowserPicture[]> {
    const samples = sampleFrames(frames, from, to, detourRate, maxDetourSamples);
    if (samples.length < 4) return [];
    const stays = await this.#inHelper<{ from: number; to: number }[]>("detours", { pictures: await Promise.all(samples.map((frame) => this.#read(frame.file))), most: maxDetours });
    if (stays.length === 0) return [];
    const secondsOf = (index: number): string => `${samples[index]!.time.toFixed(2)} s`;
    const cells = [
      { frame: samples[0]!, label: `before, ${secondsOf(0)}` },
      ...stays.map((stay) => ({ frame: samples[stay.to]!, label: `in between, ${secondsOf(stay.from)} to ${secondsOf(stay.to)}` })),
      { frame: samples.at(-1)!, label: `after, ${secondsOf(samples.length - 1)}` },
    ];
    return [{
      label: `The page looked different in between and then as before (${stays.map((stay) => `${secondsOf(stay.from)} to ${secondsOf(stay.to)}`).join(", ")}). Say what differs in between: an expected loading display, or a defect such as a jump?`,
      data: await this.#draw(cells, wholePage, 2, true),
    }];
  }

  #frameAt(time: number): Frame {
    return this.#frames.findLast((frame) => frame.time <= time + 0.05) ?? this.#frames[0]!;
  }

  /** For every frame but the first, whether the region equals that of the frame before. */
  async #standing(frames: readonly Frame[], region: BrowserRegion): Promise<boolean[]> {
    const unchanged = await this.#inHelper<boolean[]>("unchanged", {
      pictures: await Promise.all(frames.map((frame) => this.#read(frame.file))), region: region.map((value) => value / BROWSER_POSITION_RANGE),
    });
    return unchanged.slice(1);
  }

  /** The drawing page has one canvas, so pictures are drawn one after another. */
  async #inOrder<T>(entries: readonly T[], draw: (entry: T) => Promise<BrowserPicture>): Promise<BrowserPicture[]> {
    const pictures: BrowserPicture[] = [];
    for (const entry of entries) pictures.push(await draw(entry));
    return pictures;
  }

  async #draw(cells: readonly { frame: Frame; label: string }[], region: BrowserRegion, columns: number, labelled: boolean): Promise<string> {
    const drawn = await Promise.all(cells.map(async ({ frame, label }) => ({ label, data: await this.#read(frame.file), pointer: this.#pointerAt(frame.time) })));
    return this.#inHelper("drawSheet", {
      cells: drawn, columns, labelled, maxWidth: pictureWidth, maxHeight: pictureHeight, region: region.map((value) => value / BROWSER_POSITION_RANGE),
    });
  }

  #pointerAt(time: number): Pointer {
    return this.#trail.findLast((entry) => entry.time <= time) ?? this.#trail[0]!;
  }

  async #inHelper<T = string>(name: string, input: unknown): Promise<T> {
    const helper = await (this.#helper ??= (async () => {
      const opened = await this.#openHelper();
      await opened.setContent(filmPage);
      await this.#page.bringToFront();
      return opened;
    })());
    return helper.evaluate(([step, value]) => {
      const { film } = globalThis as unknown as { film: Record<string, (value: unknown) => T> };
      return film[step]!(value);
    }, [name, input] as const);
  }

  #timeline({ caption, from, to }: Scene) {
    const frames = this.#frames.filter((frame) => frame.time >= from && frame.time <= to);
    const at = (time: number): number => leadSeconds + time - from;
    return {
      caption,
      seconds: leadSeconds + to - from + tailSeconds,
      frames: frames.map(({ file, time }, index) => ({ file, at: index === 0 ? 0 : at(time) })),
      trail: [this.#pointerAt(from), ...this.#trail.filter((entry) => entry.time > from && entry.time <= to)].map(({ time, ...entry }, index) => ({ ...entry, at: index === 0 ? 0 : at(time) })),
      presses: this.#presses.filter((time) => time >= from && time <= to).map(at),
    };
  }
}
