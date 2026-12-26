/** Contract between the run panel (run-panel.html) and a host that shows it in an iframe; import-free, the VS Code extension bundles it. */

export const RUN_PANEL_PAGE = "run-panel.html";

export type RunPanelLayout = "panel" | "app";
export type RunPanelTheme = "light" | "dark";
/** The ragents.theme setting: auto follows the editor, whose current scheme the host sends as theme. */
export type RunPanelScheme = "auto" | RunPanelTheme;

/** The looks a host keeps in settings besides the scheme; values are checked by the panel against its own options. */
export interface RunPanelLooks {
  palette?: string;
  codeStyle?: string;
  corners?: string;
  density?: string;
  timestampAlign?: string;
  timestampGap?: string;
  timestampIndent?: string;
}

export interface RunPanelPageQuery extends RunPanelLooks {
  layout?: RunPanelLayout;
  run?: string;
  element?: string;
  host?: "vscode";
  /** The selected environment; the header shows it on Start, Runs, and the run. */
  connection?: string;
  theme?: RunPanelTheme;
  scheme?: RunPanelScheme;
  access?: string;
  /** The host draws the menu of the Runs button itself and accepts openRuns; without it the panel lists its server's runs. */
  runsMenu?: "host";
}

export const runPanelPageUrl = (serverUrl: string, query: RunPanelPageQuery): string => {
  const url = new URL(RUN_PANEL_PAGE, serverUrl.endsWith("/") ? serverUrl : `${serverUrl}/`);
  for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
};

/** The lower left corner of a control, as shares of the panel's width and height, so the host's zoom does not matter. */
export interface RunPanelAnchor {
  x: number;
  y: number;
}

/** A service of a run that the panel asks its host to open. */
export interface RunService {
  runId: string;
  port: number;
  /** The workstation the run works on; null for the server. */
  workstation: string | null;
  /** The server method that opens a stream to the service, with ServiceTunnelInput and ServiceTunnelResult; the plugin that shows the port names it. */
  tunnel: string;
}

/** The workstation of the host's window, registered at the run's server, with the folders it offers. */
export interface RunPanelWorkstation {
  id: string;
  label: string;
  folders: readonly string[];
}

/** With connect false the tunnel method only checks that a process of the run still listens on the port. */
export interface ServiceTunnelInput {
  runId: string;
  port: number;
  connect: boolean;
}

/** The path with query on the server where the caller opens its WebSocket leg of the stream. */
export type ServiceTunnelResult = { path: string } | null;

/** Messages from the panel to its host. */
export type RunPanelHostMessage =
  | { type: "ready" }
  | { type: "ragents.typography.request" }
  | { type: "runChanged"; runId: string | null }
  | { type: "pageChanged"; page: "start" | "runs" }
  /** Opens the host's run history below the Runs button. */
  | { type: "openRuns"; anchor: RunPanelAnchor }
  | { type: "newRun"; entryId?: string }
  /** With notice, Start shows it, such as for a run that is no longer shared with the user. */
  | { type: "showStart"; notice?: string }
  | { type: "openInCenter"; runId: string; elementId: string; title: string }
  /** The user changed the scheme or a look in the panel; the host saves it in its settings. */
  | ({ type: "appearanceChanged"; scheme?: RunPanelScheme } & RunPanelLooks)
  | { type: "login" }
  | { type: "logout" }
  | { type: "openExternal"; url: string }
  | { type: "openPage"; url: string; title: string }
  | ({ type: "openService" } & RunService);

/** The shell reads clipboard contents on behalf of its cross-origin frames. */
export interface ClipboardContent {
  text: string;
  files: File[];
}
export type RunPanelClipboardMessage = { type: "clipboardRead"; id: string };
export type ClipboardRunPanelMessage = ClipboardContent & { type: "clipboardContent"; id: string };

export interface RunPanelKeyboardMessage {
  type: "keyboardEvent";
  event: {
    type: "keydown" | "keyup";
    key: string;
    code: string;
    keyCode: number;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    repeat: boolean;
  };
}

export function isRunPanelKeyboardMessage(value: unknown): value is RunPanelKeyboardMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  if (message.type !== "keyboardEvent" || typeof message.event !== "object" || message.event === null) return false;
  const event = message.event as Record<string, unknown>;
  return (event.type === "keydown" || event.type === "keyup") && typeof event.key === "string"
    && typeof event.code === "string" && typeof event.keyCode === "number" && Number.isInteger(event.keyCode)
    && event.keyCode >= 0 && event.keyCode <= 255
    && ["ctrlKey", "metaKey", "shiftKey", "altKey", "repeat"].every((key) => typeof event[key] === "boolean");
}

/** Messages from the host to the panel. */
export type HostRunPanelMessage =
  | ({ type: "ragents.typography" } & Record<"fontSize" | "fontFamily" | "monoFamily", string>)
  /** startOptions restore the presets of a new run that a reloaded frame has not started yet. */
  | { type: "selectRun"; runId: string | null; startOptions?: Record<string, unknown> }
  | { type: "showPage"; page: "start" | "runs"; notice?: string }
  | { type: "newRun"; startOptions?: Record<string, unknown>; entryId?: string }
  | { type: "theme"; theme: RunPanelTheme }
  /** null while the window has no registered workstation or no open folder. */
  | { type: "workstation"; workstation: RunPanelWorkstation | null }
  /** The settings of the host; theme is the editor's current scheme that "auto" follows. */
  | ({ type: "appearance"; scheme: RunPanelScheme; theme: RunPanelTheme } & RunPanelLooks & Required<Pick<RunPanelLooks, "palette" | "codeStyle" | "corners" | "density">>);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535;
const isShare = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
const isStartOptions = (value: unknown): boolean => value === undefined || (isObject(value) && !Array.isArray(value));

const isWorkstation = (value: unknown): value is RunPanelWorkstation =>
  isObject(value) && isText(value.id) && isText(value.label) && Array.isArray(value.folders) && value.folders.length > 0 && value.folders.every(isText);

export const isRunPanelTheme = (value: unknown): value is RunPanelTheme => value === "light" || value === "dark";
export const isRunPanelScheme = (value: unknown): value is RunPanelScheme => value === "auto" || isRunPanelTheme(value);

const isLooks = (value: Record<string, unknown>, required: boolean): boolean =>
  (["timestampAlign", "timestampGap", "timestampIndent"] as const).every((key) => value[key] === undefined || isText(value[key]))
  && (["palette", "codeStyle", "corners", "density"] as const).every((key) => value[key] === undefined ? !required : isText(value[key]));

export const isRunPanelHostMessage = (value: unknown): value is RunPanelHostMessage => {
  if (!isObject(value)) return false;
  switch (value.type) {
    case "ready":
    case "ragents.typography.request":
    case "login":
    case "logout":
      return true;
    case "showStart":
      return value.notice === undefined || isText(value.notice);
    case "runChanged":
      return value.runId === null || isText(value.runId);
    case "pageChanged":
      return value.page === "start" || value.page === "runs";
    case "openRuns":
      return isObject(value.anchor) && isShare(value.anchor.x) && isShare(value.anchor.y);
    case "newRun":
      return value.entryId === undefined || isText(value.entryId);
    case "openInCenter":
      return isText(value.runId) && isText(value.elementId) && typeof value.title === "string";
    case "openExternal":
      return isText(value.url);
    case "openPage":
      return isText(value.url) && typeof value.title === "string";
    case "openService":
      return isText(value.runId) && isPort(value.port) && (value.workstation === null || isText(value.workstation)) && isText(value.tunnel);
    case "appearanceChanged":
      return (value.scheme === undefined || isRunPanelScheme(value.scheme)) && isLooks(value, false);
    default:
      return false;
  }
};

export const isRunPanelClipboardMessage = (value: unknown): value is RunPanelClipboardMessage =>
  isObject(value) && value.type === "clipboardRead" && isText(value.id);

export const isClipboardRunPanelMessage = (value: unknown): value is ClipboardRunPanelMessage =>
  isObject(value) && value.type === "clipboardContent" && isText(value.id) && typeof value.text === "string"
    && Array.isArray(value.files) && value.files.every((file) => file instanceof File);

export const isHostRunPanelMessage = (value: unknown): value is HostRunPanelMessage => {
  if (!isObject(value)) return false;
  switch (value.type) {
    case "ragents.typography":
      return typeof value.fontSize === "string" && /^\d+(\.\d+)?px$/.test(value.fontSize) && parseFloat(value.fontSize) > 0
        && isText(value.fontFamily) && isText(value.monoFamily);
    case "selectRun":
      return (value.runId === null || isText(value.runId)) && isStartOptions(value.startOptions);
    case "showPage":
      return (value.page === "start" || value.page === "runs") && (value.notice === undefined || isText(value.notice));
    case "newRun":
      return isStartOptions(value.startOptions) && (value.entryId === undefined || isText(value.entryId));
    case "theme":
      return isRunPanelTheme(value.theme);
    case "workstation":
      return value.workstation === null || isWorkstation(value.workstation);
    case "appearance":
      return isRunPanelScheme(value.scheme) && isRunPanelTheme(value.theme) && isLooks(value, true);
    default:
      return false;
  }
};
