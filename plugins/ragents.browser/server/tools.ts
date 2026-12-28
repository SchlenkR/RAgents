import { Type } from "typebox";
import { defineRunFunction, type AgentContribution, type RunFunction, type ToolResultPart } from "@ragents/engine";
import { alwaysAvailable } from "@ragents/host/plugin-support/tool-availability.js";
import {
  BROWSER_ACTS,
  BROWSER_MAX_CLICK_COUNT,
  BROWSER_MAX_PICTURE_RATE,
  BROWSER_MAX_WAIT_SECONDS,
  BROWSER_MAX_WHEEL_NOTCHES,
  BROWSER_MAX_WINDOW_NAME,
  BROWSER_MAX_WINDOWS,
  BROWSER_MIN_PICTURE_RATE,
  BROWSER_POSITION_RANGE,
  type BrowserPoint,
  type BrowserRegion,
  type BrowserTarget,
} from "@ragents/browser/contract";
import { pictureNotes } from "@ragents/browser/notes";
import { RunBrowser } from "./browser.js";

const targetSchema = Type.Object({
  role: Type.Optional(Type.String({ minLength: 1, description: "Accessible role, e.g. button, textbox, link, combobox." })),
  name: Type.Optional(Type.String({ description: "Exact accessible name for role." })),
  label: Type.Optional(Type.String({ minLength: 1, description: "Exact form label." })),
  text: Type.Optional(Type.String({ minLength: 1, description: "Exact visible text." })),
  testId: Type.Optional(Type.String({ minLength: 1, description: "data-testid value." })),
  css: Type.Optional(Type.String({ minLength: 1, description: "CSS selector for elements without useful accessible names." })),
  frame: Type.Optional(Type.String({ minLength: 1, description: "CSS selector of an iframe containing the target." })),
  nth: Type.Optional(Type.Integer({ minimum: 0, description: "0-based index among all matches when the target matches several elements; not together with first." })),
  first: Type.Optional(Type.Boolean({ description: "Use the first match when the target matches several elements; not together with nth." })),
}, { additionalProperties: false, description: "Use exactly one of role (with optional name), label, text, testId, css. Resolve semantic targets server-side; never copy snapshot element IDs. Zero matches fail immediately; ambiguous targets name candidates unless nth or first selects one." });

/** The same fields without their descriptions, for a second target in one tool. */
const furtherTargetSchema = Type.Object({
  role: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.Optional(Type.String()),
  label: Type.Optional(Type.String({ minLength: 1 })),
  text: Type.Optional(Type.String({ minLength: 1 })),
  testId: Type.Optional(Type.String({ minLength: 1 })),
  css: Type.Optional(Type.String({ minLength: 1 })),
  frame: Type.Optional(Type.String({ minLength: 1 })),
  nth: Type.Optional(Type.Integer({ minimum: 0 })),
  first: Type.Optional(Type.Boolean()),
}, { additionalProperties: false, description: "Same fields and rules as startTarget." });

const snapshotSchema = Type.Object({
  url: Type.String(),
  title: Type.String(),
  snapshot: Type.String({ description: "Accessible page structure; actions return at most 2000 characters, 40 lines and 300 characters per line. browser_snapshot returns up to 40000 characters." }),
  truncated: Type.Boolean({ description: "The structure was shortened; call browser_snapshot for the full snapshot." }),
  errors: Type.Array(Type.String()),
}, { additionalProperties: false });

const emptySchema = Type.Object({}, { additionalProperties: false });
const windowField = {
  window: Type.Optional(Type.String({ minLength: 1, maxLength: BROWSER_MAX_WINDOW_NAME, description: "Browser window; defaults to main." })),
};
const positionSchema = Type.Number({ minimum: 0, maximum: BROWSER_POSITION_RANGE });
const regionSchema = Type.Array(positionSchema, { minItems: 4, maxItems: 4, description: `[left, top, right, bottom] from 0 to ${BROWSER_POSITION_RANGE}; shown enlarged.` });
const measurementSchema = Type.Object({
  box: Type.Object({ x: Type.Number(), y: Type.Number(), width: Type.Number(), height: Type.Number() }, { additionalProperties: false }),
  clientWidth: Type.Number(),
  scrollWidth: Type.Number(),
  overflowX: Type.Number(),
}, { additionalProperties: false, description: "Target dimensions in CSS pixels; box coordinates are relative to the main viewport, including iframe targets. overflowX is max(0, scrollWidth - clientWidth)." });
const screenshotDescription = "Capture the real browser page as a PNG file where filename names it, by default a new file under @documents/browser/. "
  + "Name filename next to the report that shows it and embed it with a path relative to the report. Call browser_view_screenshot to see the latest capture as an image.";

const imageTools: ReadonlySet<string> = new Set(["browser_view_screenshot", "browser_operate", "browser_compare"]);

export const createBrowserFunctions = (browser: RunBrowser): RunFunction[] => [
  defineRunFunction({
    name: "browser_navigate",
    label: "Navigate browser",
    description: "Navigate this run's isolated browser to an HTTP(S) page. Returns its accessible structure and browser errors. Reuses the current run browser; other runs have separate cookies and processes. A new name in window opens another window with its own cookies, such as a second user of the application. It runs without a window; that is enough for testing, screenshots and measurements. It accepts self-signed certificates on localhost.",
    schema: Type.Object({
      url: Type.String({ minLength: 1, description: "HTTP or HTTPS address; an error status of the response fails the call." }),
      window: Type.Optional(Type.String({ minLength: 1, maxLength: BROWSER_MAX_WINDOW_NAME, description: `Name of the browser window, a new one opens it; defaults to main. At most ${BROWSER_MAX_WINDOWS} windows. The other browser functions take the same name.` })),
      disconnectable: Type.Optional(Type.Boolean({ description: "true opens the window so that browser_network_state_set can cut its connections; it then ignores the proxy settings of the machine. An already open window is reopened and loses its cookies and sign-ins." })),
      visible: Type.Optional(Type.Boolean({ description: "Set true only when the user has asked to watch: it opens a window on the screen of the machine holding the run's workspace; false hides it. Omit it otherwise, which keeps the current mode. A change restarts the browser and drops all windows, cookies and sign-ins." })),
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.navigate(caller.runId, input.url, { signal, toolCallId, window: input.window }, {
      ...(input.visible === undefined ? {} : { visible: input.visible }),
      ...(input.disconnectable === undefined ? {} : { disconnectable: input.disconnectable }),
    }) }),
  }),
  defineRunFunction({
    name: "browser_snapshot",
    label: "Read browser",
    description: "Read the current real page's full accessible structure (up to 40000 characters), title, URL and errors, including content omitted after actions. Use role/name or labels for subsequent actions; snapshot reference IDs never need to be copied.",
    schema: Type.Object(windowField, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.snapshot(caller.runId, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_click",
    label: "Click in browser",
    description: "Click a visible element with Playwright auto-waiting for operability; set clickCount: 2 to double-click. Zero matches fail immediately; multiple matches name candidates for target.nth (0-based), first: true, or a more specific target. Returns a short page snapshot; browser_snapshot reads the full structure.",
    schema: Type.Object({
      target: targetSchema,
      clickCount: Type.Optional(Type.Integer({ minimum: 1, maximum: BROWSER_MAX_CLICK_COUNT, description: "Number of clicks in quick succession; defaults to 1. 2 is a double-click, 3 a triple-click." })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.click(caller.runId, input.target, { clickCount: input.clickCount }, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_drag",
    label: "Drag in browser",
    description: "Drag startTarget onto endTarget with the mouse, dropping at its center or at endPosition. Works with native drag and drop and with pointer-based libraries. Returns a short page snapshot.",
    schema: Type.Object({
      startTarget: targetSchema,
      endTarget: furtherTargetSchema,
      endPosition: Type.Optional(Type.Object({
        x: Type.Number({ minimum: 0, description: "CSS pixels from the left edge." }),
        y: Type.Number({ minimum: 0, description: "CSS pixels from the top edge." }),
      }, { additionalProperties: false })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, ...dragging }) => ({ ...await browser.drag(caller.runId, dragging, { signal, toolCallId, window }) }),
  }),
  defineRunFunction({
    name: "browser_type",
    label: "Type in browser",
    description: "Type text into an input or textarea chosen by accessible label or another semantic target, firing the normal input events. Returns a short page snapshot; browser_snapshot reads the full structure.",
    schema: Type.Object({
      target: targetSchema,
      text: Type.String({ description: "Text that replaces the content of the field." }),
      submit: Type.Optional(Type.Boolean({ description: "Press Enter afterwards, for example to submit a form." })),
      slowly: Type.Optional(Type.Boolean({ description: "Select the content and type one character at a time, as a person does. Needed for date, time and other masked fields, which drop text set at once, and to trigger key handlers." })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.type(caller.runId, input.target, { text: input.text, submit: input.submit, slowly: input.slowly }, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_select_option",
    label: "Select in browser",
    description: "Select options in a native select element; several values select several options of a multiple select. For custom dropdowns use browser_click on the trigger and the visible option. Returns a short page snapshot; browser_snapshot reads the full structure.",
    schema: Type.Object({
      target: targetSchema,
      values: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: "Value or visible label of each option to select." }),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.selectOption(caller.runId, input.target, input.values, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_press_key",
    label: "Press browser key",
    description: "Press a key or chord such as Enter, Escape, Tab or ControlOrMeta+A on the focused element, or on target after focusing it. Returns a short page snapshot; browser_snapshot reads the full structure.",
    schema: Type.Object({
      key: Type.String({ minLength: 1, description: "Playwright key name, character or chord, such as Enter, ArrowLeft, a or ControlOrMeta+A." }),
      target: Type.Optional(targetSchema),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.pressKey(caller.runId, input.target, input.key, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_operate",
    label: "Operate browser",
    description: "Do one thing with a real mouse and keyboard, like a person who sees the screen, and get pictures of what happened. Use it for charts, canvas, 3D views, sliders and animations, and to demonstrate something in a video. "
      + "Every picture shows the mouse pointer; a blue ring around it means the left button is held. press holds the button at a place, move travels while it stays held, release lets go: turn or drag in pieces, look, correct, and release only when it is right. "
      + "By default you get the state after the action and up to three pictures on the way. Every action is filmed for browser_save_video. Invoke this native tool directly; through TypeScript it returns no pictures. Requires an image-capable model.",
    schema: Type.Object({
      do: Type.Union(BROWSER_ACTS.map((act) => Type.Literal(act))),
      at: Type.Optional(Type.Array(positionSchema, { minItems: 2, maxItems: 2, description: `[x, y] on the page, each from 0 to ${BROWSER_POSITION_RANGE}: [0, 0] is the top left corner, [${BROWSER_POSITION_RANGE}, ${BROWSER_POSITION_RANGE}] the bottom right. click, double_click, hover, press and move need at or target; release and wheel stay where the pointer is without them.` })),
      target: Type.Optional(Type.Unsafe<BrowserTarget>({ ...furtherTargetSchema, description: "Element whose center to use instead of at; same fields and rules as target of browser_click." })),
      amount: Type.Optional(Type.Integer({ minimum: -BROWSER_MAX_WHEEL_NOTCHES, maximum: BROWSER_MAX_WHEEL_NOTCHES, description: "wheel: notches, positive turns up." })),
      text: Type.Optional(Type.String({ minLength: 1, description: "type: text for the focused element." })),
      key: Type.Optional(Type.String({ minLength: 1, description: "key: key or chord such as Enter, Escape or ControlOrMeta+A." })),
      seconds: Type.Optional(Type.Number({ minimum: 0, maximum: BROWSER_MAX_WAIT_SECONDS, description: "wait: how long." })),
      look: Type.Optional(Type.Object({
        perSecond: Type.Number({ minimum: BROWSER_MIN_PICTURE_RATE, maximum: BROWSER_MAX_PICTURE_RATE, description: "Pictures per second while something changes." }),
        region: Type.Optional(regionSchema),
      }, { additionalProperties: false, description: "Look more closely at this action: a series of small pictures with their times on one sheet, at most 24, then the whole page. Set it for movement, animation and small details, together with wait to only watch." })),
      caption: Type.String({ minLength: 1, maxLength: 160, description: "What a viewer reads below the video during this action: one short sentence in the user's language, matter-of-fact." }),
      show: Type.Boolean({ description: "false leaves this action out of the video, for trying out and correcting." }),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: Type.Object({
      changed: Type.Optional(Type.Boolean({ description: "Whether the page looks different." })),
      held: Type.Boolean({ description: "Whether the left button is held." }),
    }, { additionalProperties: false }),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, at, look, ...act }) => ({ ...await browser.operate(caller.runId, {
      ...act,
      ...(at ? { at: at as unknown as BrowserPoint } : {}),
      ...(look ? { look: { perSecond: look.perSecond, ...(look.region ? { region: look.region as unknown as BrowserRegion } : {}) } } : {}),
    }, { signal, toolCallId, window }) }),
  }),
  defineRunFunction({
    name: "browser_compare",
    label: "Compare browser pictures",
    description: "Put the page as it was at an earlier time next to the page now, or next to another earlier time, in one picture. Use it before you claim that something changed, moved or stayed the same: name what differs and what is equal, then decide. Knows the pictures of browser_operate since the last video.",
    schema: Type.Object({
      time: Type.Number({ minimum: 0, description: "Seconds as named with the earlier picture." }),
      against: Type.Optional(Type.Number({ minimum: 0, description: "Seconds of the picture to compare it with; without it the page now. Name it when a picture looked wrong: by now the page may have recovered." })),
      region: Type.Optional(regionSchema),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: Type.String(),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, time, against, region }) => {
      await browser.compare(caller.runId, { time, ...(against === undefined ? {} : { against }), ...(region ? { region: region as unknown as BrowserRegion } : {}) }, { signal, toolCallId, window });
      return "The comparison is ready.";
    },
  }),
  defineRunFunction({
    name: "browser_save_video",
    label: "Save browser video",
    description: "Save the browser_operate actions with show: true since the last video as one video, each with its caption below the picture; the time between actions is cut out. Takes as long as the video plays. The next browser_operate starts a new video.",
    schema: Type.Object({
      filename: Type.Optional(Type.String({
        minLength: 1,
        description: "Where the video goes, ending in .mp4 or .webm, named as read names a file: relative to the working directory on the machine where the browser runs, or starting with @documents; defaults to a new .mp4 under @documents/browser/.",
      })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: Type.String(),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, filename }) => {
      const { reference, scenes, seconds } = await browser.saveVideo(caller.runId, filename, { signal, toolCallId, window });
      return `Saved a video of ${seconds} seconds with ${scenes} ${scenes === 1 ? "action" : "actions"}${filename === undefined ? ` as ${reference}` : ""}.`;
    },
  }),
  defineRunFunction({
    name: "browser_check",
    label: "Check browser result",
    description: "Assert visible target/text, match count or URL. frame scopes pure text checks; measure returns target dimensions and horizontal overflow. count: 0 warns if the unfiltered target has never matched on this page. Page errors are informational unless noErrors: true. Missing targets fail immediately, other assertions wait at most 5 seconds. Records success until the next action or navigation.",
    schema: Type.Object({
      target: Type.Optional(targetSchema),
      text: Type.Optional(Type.String({ minLength: 1, description: "Visible text, case-insensitive substring; inside target if given, otherwise in frame or the main page. With count, filter target matches to those containing this text." })),
      frame: Type.Optional(Type.String({ minLength: 1, description: "CSS selector of the iframe for a pure text check. Requires text without target; with target, use target.frame instead." })),
      url: Type.Optional(Type.String({ minLength: 1, description: "Expected page address, exact or as a glob pattern such as **/done." })),
      count: Type.Optional(Type.Integer({ minimum: 0, description: "Expected visible target matches, filtered by text when supplied; 0 asserts absence and warns if the unfiltered target has never matched since navigation. Requires target without nth or first." })),
      measure: Type.Optional(Type.Boolean({ description: "True returns the visible target's bounding box, clientWidth, scrollWidth and overflowX in CSS pixels. Requires target without count; choose nth or first for multiple matches. Use css: html for page overflow." })),
      noErrors: Type.Optional(Type.Boolean({ description: "Defaults to false: page errors are reported as information. Explicit true also fails on browser or network errors collected since navigation, including unrelated resource failures." })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: Type.Object({
      checkedAt: Type.String(),
      url: Type.String(),
      assertions: Type.Array(Type.String()),
      errors: Type.Array(Type.String()),
      warnings: Type.Optional(Type.Array(Type.String())),
      measurement: Type.Optional(measurementSchema),
    }, { additionalProperties: false }),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, ...input }) => ({ ...await browser.check(caller.runId, input, { signal, toolCallId, window }) }),
  }),
  defineRunFunction({
    name: "browser_resize",
    label: "Resize browser",
    description: "Resize the page viewport in CSS pixels, for example to check a narrow layout. The default is 1920 x 1080 (16:9), scale 1; the size stays until changed. Invalidates prior checks and returns a short page snapshot; browser_snapshot reads the full structure.",
    schema: Type.Object({
      width: Type.Integer({ minimum: 320, maximum: 3840, description: "Viewport width in CSS pixels." }),
      height: Type.Integer({ minimum: 240, maximum: 2160, description: "Viewport height in CSS pixels." }),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.resize(caller.runId, { width: input.width, height: input.height }, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_network_state_set",
    label: "Set browser network state",
    description: "Cut or restore the network of one window opened with disconnectable: true. offline ends its WebSockets, event streams and requests at once and new ones fail; other windows stay connected. Connection failures while offline are not listed as page errors. Returns a short page snapshot.",
    schema: Type.Object({
      state: Type.Union([Type.Literal("online"), Type.Literal("offline")]),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: snapshotSchema,
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, input) => ({ ...await browser.setNetworkState(caller.runId, input.state, { signal, toolCallId, window: input.window }) }),
  }),
  defineRunFunction({
    name: "browser_take_screenshot",
    label: "Capture browser",
    description: screenshotDescription,
    schema: Type.Object({
      label: Type.Optional(Type.String({ maxLength: 200, description: "Name of the capture in the run's browser evidence; defaults to Browser screenshot." })),
      filename: Type.Optional(Type.String({
        minLength: 1,
        description: "Where the PNG goes, named as read names a file: relative to the working directory on the machine where the browser runs, "
          + "or starting with @documents, e.g. @documents/review/shots/home.png; defaults to a new file under @documents/browser/.",
      })),
      fullPage: Type.Optional(Type.Boolean({ description: "Capture the whole scrollable page instead of the viewport; defaults to false." })),
      ...windowField,
    }, { additionalProperties: false }),
    resultSchema: Type.String(),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId, { window, ...input }) => {
      const { reference } = await browser.takeScreenshot(caller.runId, input, { signal, toolCallId, window });
      return input.filename === undefined ? `Saved the screenshot as ${reference}.` : "Saved the screenshot.";
    },
  }),
  defineRunFunction({
    name: "browser_view_screenshot",
    label: "View browser screenshot",
    description: "View this run's latest screenshot as native image input without a path. Invoke this native tool directly to receive pixels; calling it through TypeScript only verifies image availability. Requires an image-capable model for native image input.",
    schema: emptySchema,
    resultSchema: Type.String(),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller, signal }, toolCallId) => {
      signal?.throwIfAborted();
      await browser.image(caller.runId, { signal, toolCallId });
      return "The latest browser screenshot of this run is available.";
    },
  }),
  defineRunFunction({
    name: "browser_close",
    label: "Close browser",
    description: "Close this run's browser with all its windows and discard its cookies, or only the named window. Saved screenshots remain where they were stored.",
    schema: Type.Object({
      window: Type.Optional(Type.String({ minLength: 1, maxLength: BROWSER_MAX_WINDOW_NAME, description: "Closes only this window; omit it to close all." })),
    }, { additionalProperties: false }),
    resultSchema: Type.Object({ closed: Type.Boolean() }, { additionalProperties: false }),
    available: alwaysAvailable,
    executionMode: "sequential",
    run: async ({ caller }, _toolCallId, input) => { await browser.close(caller.runId, { window: input.window }); return { closed: true }; },
  }),
];

const picturesOf = (browser: RunBrowser, runId: string, toolCallId: string | undefined): readonly ToolResultPart[] => {
  const taken = browser.takenPictures(runId, toolCallId);
  if (!taken) throw new Error("The pictures of this call are no longer available. Call browser_operate again.");
  return [
    ...pictureNotes(taken, taken.errors).map((text) => ({ type: "text" as const, text })),
    ...taken.pictures.flatMap(({ label, data }) => [{ type: "text" as const, text: label }, { type: "image" as const, data, mimeType: "image/jpeg" }]),
  ];
};

export const createBrowserImageContribution = (browser: RunBrowser): AgentContribution => ({
  id: "ragents.browser.image",
  afterToolCall: async ({ runId }, outcome, call) => {
    if (outcome.isError || !imageTools.has(outcome.toolName)) return undefined;
    try {
      call.signal?.throwIfAborted();
      if (!call.modelReadsImages) throw new Error("The selected model does not support images. View the screenshot in the documents or choose an image-capable model.");
      if (outcome.toolName !== "browser_view_screenshot") return { content: picturesOf(browser, runId, outcome.toolCallId) };
      const data = (await browser.image(runId, call.signal ? { signal: call.signal } : {})).toString("base64");
      call.signal?.throwIfAborted();
      return { content: [
        { type: "text", text: "Latest browser screenshot of this run." },
        { type: "image", data, mimeType: "image/png" },
      ] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  },
});
