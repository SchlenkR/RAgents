import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ArrowUpRightIcon, BookOpenIcon } from "lucide-react";
import { Button, Dialog, DialogBody, DialogContent, InteractiveItem } from "./ui";
import { guideChapters, navigationGroups } from "../../../scripts/homepage/guide-chapters";
import { helpSampleRequest } from "./help-samples";

export function HelpDialog({ onClose, sampleEntries, onStartSample }: {
  onClose: () => void;
  sampleEntries: readonly string[];
  onStartSample: (entry: string) => void;
}) {
  const [page, setPage] = useState<string>();
  const closeRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  const launching = useRef(false);
  useEffect(() => () => cleanupRef.current?.(), [page]);
  useEffect(() => {
    const frame = frameRef.current?.contentWindow;
    if (!frame) return;
    const announce = () => frame.postMessage({ type: "ragents:help-context", canStartSamples: sampleEntries.length > 0,
      entries: sampleEntries }, window.location.origin);
    const receive = (event: MessageEvent) => {
      const request = helpSampleRequest(event, frame, window.location.origin, sampleEntries);
      if (request?.type === "ready") announce();
      if (request?.type === "start" && !launching.current) {
        launching.current = true;
        onStartSample(request.entry);
      }
    };
    window.addEventListener("message", receive);
    announce();
    return () => window.removeEventListener("message", receive);
  }, [onStartSample, page, sampleEntries]);

  const connectFrame = () => {
    cleanupRef.current?.();
    const frame = frameRef.current;
    const document = frame?.contentDocument;
    const view = document?.defaultView;
    if (!frame || !document || !view) return;

    for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      if (new URL(link.href).origin !== window.location.origin) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        const elements = [...document.querySelectorAll<HTMLElement>(
          "a[href], button, input, select, textarea, summary, [tabindex]",
        )].filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
        const boundary = event.shiftKey ? elements[0] : elements.at(-1);
        if (!elements.length || document.activeElement === boundary || document.activeElement === document.body) {
          if (!event.shiftKey && document.activeElement === document.body && elements.length) return;
          event.preventDefault();
          closeRef.current?.focus();
        }
      }
    };
    view.addEventListener("keydown", handleKey);
    cleanupRef.current = () => view.removeEventListener("keydown", handleKey);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent heading={<span className="flex items-center gap-2"><BookOpenIcon className="size-4" />Guide</span>} aria-label="Help"
        closeRef={closeRef} closeLabel="Close help" initialFocus={closeRef} scope="page" size="full"
        headerActions={page
          ? <Button onClick={() => setPage(undefined)} size="sm" variant="ghost"><ArrowLeftIcon />Chapters</Button>
          : <Button onClick={() => setPage("index.html")} size="sm" variant="ghost">Homepage</Button>}>
        {page === undefined ? <DialogBody className="@container/guide gap-4">
          {navigationGroups.map((group) => <section key={group.title} className="grid gap-1 @[680px]/guide:grid-cols-[132px_minmax(0,1fr)] @[680px]/guide:gap-3">
            <h2 className="py-1 font-semibold text-muted-foreground">{group.title}</h2>
            <div className="grid min-w-0 gap-1 @max-[680px]/guide:entry-list @max-[680px]/guide:gap-0">
              {group.chapters.map((id) => {
                const chapter = guideChapters.find((entry) => entry.id === id)!;
                return <InteractiveItem className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 p-1 text-left @[680px]/guide:grid-cols-[194px_minmax(0,1fr)_auto]"
                  key={id} onClick={() => setPage(`guide-${id}.html`)}>
                  <span className="text-primary">{chapter.title}</span>
                  <span className="col-start-1 row-start-2 text-muted-foreground @[680px]/guide:col-start-2 @[680px]/guide:row-start-1">{chapter.description}</span>
                  <ArrowUpRightIcon className="size-4 text-muted-foreground" />
                </InteractiveItem>;
              })}
            </div>
          </section>)}
        </DialogBody> : <iframe
          className="min-h-0 w-full min-w-0 flex-[1_1_0] bg-background"
          onLoad={connectFrame}
          ref={frameRef}
          src={`${import.meta.env.BASE_URL}help/${page}`}
          tabIndex={0}
          aria-label="RAgents: homepage and documentation"
        />}
      </DialogContent>
    </Dialog>
  );
}
