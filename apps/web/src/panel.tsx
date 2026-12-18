import "./ui/tailwind.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { HistoryDropdown } from "./panel/HistoryDropdown";
import { PanelPage } from "./panel/PanelPage";
import { isPanelHistoryMessage, isPanelStateMessage, type PanelAction, type PanelHistory, type PanelState } from "./panel/contract";
import { applyAppearance, initializeAppearance } from "./appearance";
import { initializeTheme } from "./theme";
import { bindHostTypography } from "./zoom";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const root = document.getElementById("root");
if (!root) throw new Error("Root element is missing");

const vscode = acquireVsCodeApi();
// Over a server's interface the page has no state of its own and draws only the run history.
const embedded = document.getElementById("state")?.textContent;
const initial = embedded ? JSON.parse(embedded) as PanelState : undefined;
document.documentElement.dataset.host = "vscode";
const disposeTypography = bindHostTypography(window);
import.meta.hot?.dispose(disposeTypography);
const theme = initializeTheme(window);
initializeAppearance(window);

const send = (action: PanelAction) => vscode.postMessage({ type: "ragents.panel", ...action });

const useLooks = (state: PanelState | undefined) => {
  const preference = state?.theme;
  const looks = state?.looks;
  useEffect(() => { if (preference) theme.setPreference(preference); }, [preference]);
  useEffect(() => { if (looks) applyAppearance(looks); }, [looks]);
};

function App() {
  const [state, setState] = useState(initial);
  const [history, setHistory] = useState<PanelHistory>();
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (isPanelStateMessage(event.data)) setState(event.data.state);
      else if (isPanelHistoryMessage(event.data)) setHistory(event.data.history);
    };
    window.addEventListener("message", listener);
    send({ action: "historyReady" });
    if (initial?.page === "connections") send({ action: "refreshHosts" });
    return () => window.removeEventListener("message", listener);
  }, []);
  useLooks(state ?? history?.state);
  const closeHistory = () => {
    setHistory(undefined);
    send({ action: "closeHistory" });
    document.getElementById("frame")?.focus();
  };
  return <>
    {state && <PanelPage send={send} state={state} />}
    {history && <HistoryDropdown history={history} onClose={closeHistory} send={send} />}
  </>;
}

createRoot(root).render(<StrictMode><App /></StrictMode>);
