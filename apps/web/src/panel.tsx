import "./ui/tailwind.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { PanelPage } from "./panel/PanelPage";
import { ViewDropdown } from "./panel/ViewDropdown";
import { isPanelDropdownMessage, isPanelStateMessage, type PanelAction, type PanelDropdown, type PanelState } from "./panel/contract";
import { applyAppearance, initializeAppearance } from "./appearance";
import { initializeTheme } from "./theme";
import { bindHostTypography } from "./zoom";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const root = document.getElementById("root");
if (!root) throw new Error("Root element is missing");

const vscode = acquireVsCodeApi();
// Over a server's interface the page has no state of its own and draws only the dropdowns of the title bar.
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
  const [dropdown, setDropdown] = useState<PanelDropdown>();
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (isPanelStateMessage(event.data)) setState(event.data.state);
      else if (isPanelDropdownMessage(event.data)) setDropdown(event.data.dropdown);
    };
    window.addEventListener("message", listener);
    send({ action: "dropdownReady" });
    if (initial?.page === "connections") send({ action: "refreshHosts" });
    return () => window.removeEventListener("message", listener);
  }, []);
  useLooks(state ?? dropdown?.state);
  const closeDropdown = () => {
    setDropdown(undefined);
    send({ action: "closeDropdown" });
    document.getElementById("frame")?.focus();
  };
  return <>
    {state && <PanelPage send={send} state={state} />}
    {dropdown && <ViewDropdown dropdown={dropdown} key={dropdown.kind} onClose={closeDropdown} send={send} />}
  </>;
}

createRoot(root).render(<StrictMode><App /></StrictMode>);
