import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { isRunPanelHostMessage, type RunPanelHostMessage, type RunPanelLooks, type RunPanelScheme, type RunPanelTheme, type HostRunPanelMessage } from "@ragents/ui/run-panel/host-contract.ts";
import { isPanelActionMessage, type PanelActionMessage, type PanelDropdown, type PanelState } from "../../web/src/panel/contract";
import { errorHtml, frameHtml, panelHtml, type PageAssets } from "./webview-html";

export interface FrameSettings {
  /** What the title and the page call the server. */
  name: string;
  serverUrl: string;
  theme: RunPanelTheme;
  scheme: RunPanelScheme;
  looks: RunPanelLooks;
  accessToken: string | undefined;
}

export interface WebviewBridge {
  zoom(): number;
  /** Address, appearance, and token of a server; only a connected session provides them. */
  frame(connection: string): FrameSettings | undefined;
  /** The selected server and optional run; undefined shows local connection management. */
  selection(): { connection: string; runId: string | undefined } | undefined;
  panel(): PanelState;
  handle(connection: string, message: RunPanelHostMessage, source: "panel" | "app"): void;
  panelAction(message: PanelActionMessage): void;
}

const PANEL_TITLE = "RAgents";

/** What the panel shows after rendering; a kept iframe needs its commands as a message. */
export type PanelRendering = "page" | "frame-kept" | "frame-created" | "error";

const nonce = () => randomBytes(16).toString("base64");

const zoomOf = (bridge: WebviewBridge): { zoom: number } | { error: string } => {
  try { return { zoom: bridge.zoom() }; } catch (cause) { return { error: cause instanceof Error ? cause.message : String(cause) }; }
};

const relay = (webview: vscode.Webview, bridge: WebviewBridge, connection: () => string | undefined, source: "panel" | "app"): vscode.Disposable =>
  webview.onDidReceiveMessage((message: unknown) => {
    if (isPanelActionMessage(message)) { bridge.panelAction(message); return; }
    if (!isRunPanelHostMessage(message)) return;
    const name = connection();
    if (name !== undefined) bridge.handle(name, message, source);
  });

/** The selected server's interface, or local connection management while no frame is available. */
export class PanelView implements vscode.WebviewViewProvider {
  #view: vscode.WebviewView | undefined;
  #showsPage = false;
  #showsError = false;
  #frameKey: string | undefined;

  constructor(private readonly bridge: WebviewBridge, private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.#view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist/webview")] };
    const subscription = relay(view.webview, this.bridge, () => this.bridge.selection()?.connection, "panel");
    view.onDidDispose(() => {
      subscription.dispose();
      if (this.#view === view) this.#view = undefined;
    });
    this.#showsPage = false;
    this.#frameKey = undefined;
    this.render();
  }

  get visible(): boolean {
    return this.#view?.visible ?? false;
  }

  /** Redraws the panel page or builds the iframe; an unchanged iframe keeps its state. */
  render(): PanelRendering {
    const view = this.#view;
    if (!view) return "page";
    const zoom = zoomOf(this.bridge);
    if ("error" in zoom) {
      this.#showsPage = false;
      this.#frameKey = undefined;
      this.#showsError = true;
      view.webview.html = errorHtml({ nonce: nonce(), title: PANEL_TITLE, message: zoom.error });
      return "error";
    }
    this.#showsError = false;
    const selection = this.bridge.selection();
    const frame = selection ? this.bridge.frame(selection.connection) : undefined;
    view.title = selection ? `${PANEL_TITLE}: ${frame?.name ?? selection.connection}` : PANEL_TITLE;
    if (!selection || !frame) {
      this.#renderPage(view, zoom.zoom);
      return "page";
    }
    const key = `${selection.connection}|${frame.serverUrl}|${frame.accessToken ?? ""}`;
    if (!this.#showsPage && this.#frameKey === key) return "frame-kept";
    this.#showsPage = false;
    this.#frameKey = key;
    view.webview.html = frameHtml({
      serverUrl: frame.serverUrl,
      query: { run: selection.runId, host: "vscode", connection: frame.name, theme: frame.theme, scheme: frame.scheme, ...frame.looks, access: frame.accessToken, runsMenu: "host" },
      nonce: nonce(),
      title: PANEL_TITLE,
      zoom: zoom.zoom,
      page: this.#assets(view.webview),
    });
    return "frame-created";
  }

  #renderPage(view: vscode.WebviewView, zoom: number): void {
    const state = this.bridge.panel();
    if (this.#showsPage) {
      void view.webview.postMessage({ type: "ragents.panel.state", state });
      return;
    }
    this.#showsPage = true;
    this.#frameKey = undefined;
    view.webview.html = panelHtml({ nonce: nonce(), title: PANEL_TITLE, state, zoom, ...this.#assets(view.webview) });
  }

  #assets(webview: vscode.Webview): PageAssets {
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist/webview", name)).toString();
    return { scriptUri: asset("panel.js"), styleUri: asset("panel.css"), cspSource: webview.cspSource };
  }

  /** Draws the runs or servers over the view or closes them; it stays with the local page and never reaches a server's interface. */
  dropdown(dropdown: PanelDropdown | undefined): void {
    void this.#view?.webview.postMessage({ type: "ragents.dropdown", ...(dropdown ? { dropdown } : {}) });
  }

  zoomChanged(): void {
    const zoom = zoomOf(this.bridge);
    if (this.#showsError || "error" in zoom) this.render();
    else void this.#view?.webview.postMessage({ type: "ragents.zoom", zoom: zoom.zoom });
  }

  post(message: HostRunPanelMessage): void {
    void this.#view?.webview.postMessage(message);
  }

  /** The badge on the view counts what the runs are currently waiting for; without an open input, there is none. */
  badge(value: number, tooltip: string): void {
    if (this.#view) this.#view.badge = value > 0 ? { value, tooltip } : undefined;
  }

  /** Without a built view, show displays nothing; then the view's command first brings it into the sidebar. */
  reveal({ focus = false } = {}): void {
    if (this.#view) this.#view.show(!focus);
    else void vscode.commands.executeCommand("ragents.runPanel.focus");
  }
}

interface OpenPanel {
  panel: vscode.WebviewPanel;
  connection: string;
  runId: string;
  elementId: string;
  title: string;
  showsError: boolean;
}

/** A mini-app as an editor tab; one panel per (server, run, element), opening it again brings it to the front. */
export class AppPanels {
  readonly #panels = new Map<string, OpenPanel>();

  constructor(private readonly bridge: WebviewBridge) {}

  open(connection: string, runId: string, elementId: string, title: string, runTitle: string | undefined): void {
    const key = JSON.stringify([connection, runId, elementId]);
    const existing = this.#panels.get(key);
    if (existing) {
      existing.panel.reveal(undefined, false);
      return;
    }
    const panel = vscode.window.createWebviewPanel("ragents.app", runTitle ? `${title} - ${runTitle}` : title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [],
    });
    const entry: OpenPanel = { panel, connection, runId, elementId, title, showsError: false };
    this.#panels.set(key, entry);
    const subscription = relay(panel.webview, this.bridge, () => connection, "app");
    panel.onDidDispose(() => {
      subscription.dispose();
      this.#panels.delete(key);
    });
    this.#render(entry);
  }

  /** Closes all tabs of a server; an ended session leaves no mini-app open. */
  closeConnection(connection: string): void {
    for (const entry of [...this.#panels.values()]) if (entry.connection === connection) entry.panel.dispose();
  }

  zoomChanged(): void {
    const zoom = zoomOf(this.bridge);
    for (const entry of this.#panels.values()) {
      if (entry.showsError || "error" in zoom) this.#render(entry);
      else void entry.panel.webview.postMessage({ type: "ragents.zoom", zoom: zoom.zoom });
    }
  }

  post(message: HostRunPanelMessage): void {
    for (const entry of this.#panels.values()) void entry.panel.webview.postMessage(message);
  }

  dispose(): void {
    for (const entry of [...this.#panels.values()]) entry.panel.dispose();
  }

  #render(entry: OpenPanel): void {
    const frame = this.bridge.frame(entry.connection);
    if (!frame) return;
    const zoom = zoomOf(this.bridge);
    entry.showsError = "error" in zoom;
    if ("error" in zoom) {
      entry.panel.webview.html = errorHtml({ nonce: nonce(), title: entry.title, message: zoom.error });
      return;
    }
    entry.panel.webview.html = frameHtml({
      serverUrl: frame.serverUrl,
      query: { layout: "app", run: entry.runId, element: entry.elementId, host: "vscode", connection: frame.name, theme: frame.theme, scheme: frame.scheme, ...frame.looks, access: frame.accessToken },
      nonce: nonce(),
      title: entry.title,
      zoom: zoom.zoom,
    });
  }
}
