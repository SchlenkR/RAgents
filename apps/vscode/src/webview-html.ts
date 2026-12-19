import { isRunPanelKeyboardMessage, runPanelPageUrl, type RunPanelPageQuery } from "@ragents/ui/run-panel/host-contract.ts";
import { parseZoomSetting, ZOOM_MAX, ZOOM_MIN } from "./settings";
import type { PanelState } from "../../web/src/panel/contract";

export interface FrameOptions {
  serverUrl: string;
  query: RunPanelPageQuery;
  nonce: string;
  title: string;
  zoom?: number;
  /** The built page that draws the title bar's dropdowns over the server's interface; loaded when one first opens. */
  page?: PageAssets;
}

/** The built page from dist/webview, as webview addresses, plus the CSP source of the webview. */
export interface PageAssets {
  scriptUri: string;
  styleUri: string;
  cspSource: string;
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);

const zoomHtml = (nonce: string, zoom: number): string => `<style nonce="${nonce}">
html{--ragents-zoom:${parseZoomSetting(zoom) / 100};height:100%;width:100%;overflow:hidden}
body{zoom:var(--ragents-zoom);height:100%;width:100%;margin:0;padding:0;overflow:hidden}
</style><script nonce="${nonce}">
window.addEventListener("message", (event) => {
  if (event.origin !== window.origin) return;
  const message = event.data;
  if (message?.type !== "ragents.zoom" || typeof message.zoom !== "number" || !Number.isFinite(message.zoom) || message.zoom < ${ZOOM_MIN} || message.zoom > ${ZOOM_MAX}) return;
  document.documentElement.style.setProperty("--ragents-zoom", String(message.zoom / 100));
});
</script>`;

const typographyHtml = (nonce: string): string => `<style nonce="${nonce}">
html{--host-font-size:var(--vscode-chat-font-size,var(--vscode-font-size,13px));--host-font-family:var(--vscode-chat-font-family,var(--vscode-font-family,sans-serif));--host-mono-family:var(--vscode-editor-font-family,monospace)}
</style><script nonce="${nonce}">
(() => {
  const send = () => {
    const frame = document.getElementById("frame");
    if (!frame?.contentWindow) return;
    const style = getComputedStyle(document.documentElement);
    frame.contentWindow.postMessage({ type: "ragents.typography",
      fontSize: style.getPropertyValue("--host-font-size").trim(),
      fontFamily: style.getPropertyValue("--host-font-family").trim(),
      monoFamily: style.getPropertyValue("--host-mono-family").trim()
    }, new URL(frame.src).origin);
  };
  window.addEventListener("message", (event) => {
    const frame = document.getElementById("frame");
    if (event.data?.type === "ragents.typography.request" && event.source === frame?.contentWindow && event.origin === new URL(frame.src).origin) send();
  });
  window.addEventListener("DOMContentLoaded", () => {
    document.getElementById("frame")?.addEventListener("load", send);
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    observer.observe(document.body, { attributes: true, attributeFilter: ["style", "class"] });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
    send();
  }, { once: true });
})();
</script>`;

/** Shown instead of the view when a setting prevents it from rendering; the view is rebuilt once the setting is fixed. */
export const errorHtml = ({ nonce, title, message }: { nonce: string; title: string; message: string }): string => `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}';">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">body{margin:0;padding:12px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-errorForeground)}</style>
</head>
<body><p>RAgents: ${escapeHtml(message)}</p></body>
</html>`;

const looksAttributes = (looks: PanelState["looks"]): string => !looks ? "" : [
  ["palette", looks.palette],
  ["code-style", looks.codeStyle],
  ["corners", looks.corners],
  ["density", looks.density],
  ["timestamp-align", looks.timestampAlign],
  ["timestamp-gap", looks.timestampGap],
  ["timestamp-indent", looks.timestampIndent],
].flatMap(([name, value]) => value === undefined ? [] : [` data-${name}="${escapeHtml(value)}"`]).join("");

export const serverOrigin = (serverUrl: string): string => new URL(serverUrl).origin;

const pageStyleSources = ({ cspSource }: PageAssets): string =>
  `style-src ${cspSource} 'unsafe-inline'; font-src ${cspSource}; img-src ${cspSource} data:;`;

const dropdownHtml = ({ scriptUri, styleUri }: PageAssets, nonce: string): string => `<div id="root"></div>
<script nonce="${nonce}">
(() => {
  const vscode = window.ragentsHost;
  window.acquireVsCodeApi = () => vscode;
  const load = (event) => {
    if (event.source === document.getElementById("frame").contentWindow || event.data?.type !== "ragents.dropdown" || !event.data.dropdown) return;
    window.removeEventListener("message", load);
    const style = Object.assign(document.createElement("link"), { rel: "stylesheet", href: ${JSON.stringify(styleUri)} });
    const script = Object.assign(document.createElement("script"), { type: "module", nonce: ${JSON.stringify(nonce)}, src: ${JSON.stringify(scriptUri)} });
    style.addEventListener("load", () => document.body.append(script), { once: true });
    document.head.append(style);
  };
  window.addEventListener("message", load);
  vscode.postMessage({ type: "ragents.panel", action: "dropdownReady" });
})();
</script>`;

/** The webview frames the shared web entry alias and bridges host messages and clipboard access. */
export const frameHtml = ({ serverUrl, query, nonce, title, zoom = 100, page }: FrameOptions): string => {
  const origin = serverOrigin(serverUrl);
  const url = runPanelPageUrl(serverUrl, query);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; script-src 'nonce-${nonce}'; ${page ? pageStyleSources(page) : `style-src 'nonce-${nonce}';`}">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">html,body{background:transparent}iframe{display:block;height:100%;width:100%;border:0}</style>
${zoomHtml(nonce, zoom)}
${typographyHtml(nonce)}
</head>
<body>
<iframe id="frame" src="${escapeHtml(url)}" allow="clipboard-read; clipboard-write" title="${escapeHtml(title)}"></iframe>
<script nonce="${nonce}">
(() => {
  const vscode = window.ragentsHost = acquireVsCodeApi();
  const frame = document.getElementById("frame");
  const origin = ${JSON.stringify(origin)};
  const isKeyboardMessage = ${isRunPanelKeyboardMessage.toString()};
  const readClipboard = (id) => {
    const field = document.createElement("textarea");
    field.setAttribute("aria-hidden", "true");
    field.style.position = "fixed";
    field.style.top = "-1000px";
    field.style.opacity = "0";
    let files = [];
    field.addEventListener("paste", (event) => {
      files = Array.from(event.clipboardData?.files ?? []);
    }, { once: true });
    document.body.appendChild(field);
    field.focus();
    document.execCommand("paste");
    const text = field.value;
    field.remove();
    frame.focus({ preventScroll: true });
    frame.contentWindow.postMessage({ type: "clipboardContent", id, text, files }, origin);
  };
  window.addEventListener("message", (event) => {
    if (event.source === frame.contentWindow) {
      if (event.origin !== origin) return;
      if (event.data?.type === "ragents.typography.request" || event.data?.type === "ragents.panel") return;
      if (event.data && event.data.type === "clipboardRead") readClipboard(event.data.id);
      else if (event.data && event.data.type === "keyboardEvent") {
        if (isKeyboardMessage(event.data)) window.dispatchEvent(new KeyboardEvent(event.data.event.type, { ...event.data.event, bubbles: true, cancelable: true }));
      }
      else vscode.postMessage(event.data);
      return;
    }
    if (event.data?.type !== "ragents.zoom" && event.data?.type !== "ragents.dropdown" && frame.contentWindow) frame.contentWindow.postMessage(event.data, origin);
  });
})();
</script>
${page ? dropdownHtml(page, nonce) : ""}
</body>
</html>`;
};

export interface PanelPageOptions extends PageAssets {
  nonce: string;
  title: string;
  zoom?: number;
  state: PanelState;
}

/** Connection management stays local even when no server can deliver its interface. */
export const panelHtml = ({ nonce, title, state, scriptUri, styleUri, cspSource, zoom = 100 }: PanelPageOptions): string => `<!DOCTYPE html>
<html lang="en" data-host="vscode" data-theme="${state.theme}"${looksAttributes(state.looks)}>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${cspSource} 'unsafe-inline'; font-src ${cspSource}; img-src ${cspSource} data:;">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${styleUri}">
${zoomHtml(nonce, zoom)}
${typographyHtml(nonce)}
</head>
<body>
<div id="root"></div>
<script type="application/json" id="state">${JSON.stringify(state).replace(/</g, "\\u003c")}</script>
<script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
