import { useLayoutEffect, useRef } from "react";
import { ConnectionsPage } from "./ConnectionsPage";
import type { PanelPageProps } from "./page-props";
import { RunsPage } from "./RunsPage";
import { SharePanel } from "./SharePanel";

export function PanelPage(props: PanelPageProps) {
  const main = useRef<HTMLElement>(null);
  const scrolled = useRef(0);
  // Hiding the page behind an open run drops its scroll position; showing it again restores the last one.
  useLayoutEffect(() => {
    if (main.current && scrolled.current > 0) main.current.scrollTop = scrolled.current;
  }, []);
  const { page, sharing } = props.state;
  if (page !== "connections" && props.state.connections.length !== 1) throw new Error("Runs requires exactly one server.");
  const shared = sharing && props.state.connections.find((connection) => connection.name === sharing.connection)?.runs.find((run) => run.id === sharing.runId);
  const shareAnchor = () => {
    const button = [...main.current?.querySelectorAll<HTMLElement>("[data-share-run]") ?? []]
      .find((element) => element.dataset.shareRun === sharing?.runId);
    if (button) return button;
    const page = main.current;
    return page && { contextElement: page, getBoundingClientRect: () => {
      const bounds = page.getBoundingClientRect();
      return new DOMRect(bounds.x, bounds.y, bounds.width, 0);
    } };
  };
  return <main data-page={page === "connections" ? "connections" : "runs"} className="relative h-full min-w-0 overflow-y-auto px-2 pb-12 [scrollbar-gutter:stable]" ref={main} tabIndex={-1}
    onScroll={(event) => { if (event.currentTarget.clientHeight > 0) scrolled.current = event.currentTarget.scrollTop; }}>
    <div className="@container/panel w-full min-w-0">
      <div className={`mx-auto max-w-page ${page === "connections" ? "pt-2" : ""}`}>
        {page === "connections" ? <ConnectionsPage {...props} /> : <RunsPage key={props.state.connections[0]!.name} {...props} />}
      </div>
    </div>
    {sharing && <SharePanel anchor={shareAnchor} id="run-sharing-dropdown" key={`${sharing.connection}\u0000${sharing.runId}`} onOpenChange={(open) => { if (!open) props.send({ action: "closeSharing" }); }}
      onSave={(next) => props.send({ action: "share", name: sharing.connection, runId: sharing.runId, sharing: next })} runTitle={shared?.title} sharing={sharing} />}
  </main>;
}
