import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import type { SessionContext, SessionNavigation, WorkspaceTabContribution } from "../PluginRegistry";
import { dropdownPanelStyle } from "@ragents/ui/ui/dropdown-panel.ts";
import { PopupHeader } from "@ragents/ui/ui/popup-header.tsx";
import { RUN_PANEL_WORKSPACE_ID } from "./workspace-state";
import { PanelActivity } from "./PanelActivity";
import { WorkspaceTabPanel } from "./WorkspaceTabPanel";

/** Inspection overlays the selected content; visited keepMounted tabs retain their state. */
export function RunPanelWorkspace({ navigation, onClose, open, session, tabs }: {
  navigation: SessionNavigation;
  onClose: () => void;
  open: boolean;
  session: SessionContext;
  tabs: readonly WorkspaceTabContribution[];
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [visited, setVisited] = useState<readonly string[]>([]);
  const activeTabId = open ? navigation.activeTabId : undefined;
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  useEffect(() => {
    if (activeTabId === undefined) return;
    setVisited((current) => current.includes(activeTabId) ? current : [...current, activeTabId]);
    const section = sectionRef.current;
    if (section && !section.contains(document.activeElement)) section.focus({ preventScroll: true });
  }, [activeTabId]);

  return <>
    {open && <div aria-hidden className="absolute inset-0 z-[60] bg-backdrop duration-200 animate-in fade-in-0" onClick={onClose} />}
    <section
      aria-label="Sidebar"
      className={cn(dropdownPanelStyle, "absolute inset-2 z-[70] flex flex-col gap-3 overflow-hidden outline-hidden duration-100 animate-in fade-in-0 zoom-in-95 @min-[960px]/chat-content:left-[40%]")}
      hidden={!open}
      id={RUN_PANEL_WORKSPACE_ID}
      inert={!open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
      ref={sectionRef}
      tabIndex={-1}
    >
      <PopupHeader heading={<h2 className="truncate">{activeTab?.label}</h2>}
        headerActions={activeTab?.Header && <activeTab.Header active navigation={navigation} selection={navigation.selectionFor(activeTab.id)} session={session} />}
        closeLabel="Close sidebar" onCloseClick={onClose} renderClose={(button) => button} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {mountedTabs(tabs, activeTabId, visited).map((tab) => <div className={cn("absolute inset-0 flex min-h-0 flex-col", tab.id !== activeTabId && "pointer-events-none invisible")} key={tab.id}>
          <PanelActivity active={tab.id === activeTabId}>
            <WorkspaceTabPanel Panel={tab.Panel} active={tab.id === activeTabId} navigation={navigation} selection={navigation.selectionFor(tab.id)} session={session} />
          </PanelActivity>
        </div>)}
      </div>
    </section>
  </>;
}

export const mountedTabs = (
  tabs: readonly WorkspaceTabContribution[],
  activeTabId: string | undefined,
  visited: readonly string[],
): readonly WorkspaceTabContribution[] =>
  tabs.filter((tab) => tab.id === activeTabId || tab.keepMounted === true && visited.includes(tab.id));
