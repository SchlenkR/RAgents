import { useCallback, useEffect, useRef, type ComponentType } from "react";
import { Modal } from "./ui/modal";
import type { OverviewPanelContext, OverviewPanelContribution, PluginRegistry } from "./PluginRegistry";

interface OverviewProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  registry: PluginRegistry;
  panels: readonly OverviewPanelContribution[];
  onBusy: (id: string, busy: boolean) => void;
}

const FOCUSABLE_SELECTOR =
  "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** The shared shell opens contributions placed in the overview. */
export function Overview({ onBusy, onClose, onOpen, open, panels, registry }: OverviewProps) {
  const overviewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const overview = overviewRef.current;
      if (!overview || overview.contains(document.activeElement)) return;
      overview.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <Modal heading="Overview" className="max-h-[900px] max-w-[1440px]" keepMounted onClose={onClose} open={open} scope="workspace" size="full">
      <div className="flex min-h-0 min-w-0 flex-1 gap-4 max-[900px]:flex-col" id="app-overview" ref={overviewRef}>
      {panels.map(({ id, Panel }) => (
        <OverviewPanelHost id={id} key={id} onBusy={onBusy} onClose={onClose} onOpen={onOpen} open={open} Panel={Panel} registry={registry} />
      ))}
      </div>
    </Modal>
  );
}

function OverviewPanelHost({ id, onBusy, onClose, onOpen, open, Panel, registry }: {
  id: string;
  onBusy: (id: string, busy: boolean) => void;
  open: boolean;
  Panel: ComponentType<OverviewPanelContext>;
  onOpen: () => void;
  onClose: () => void;
  registry: PluginRegistry;
}) {
  const reportBusy = useCallback((busy: boolean) => onBusy(id, busy), [id, onBusy]);
  useEffect(() => () => onBusy(id, false), [id, onBusy]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Panel onBusy={reportBusy} onClose={onClose} onOpen={onOpen} open={open} registry={registry} />
    </div>
  );
}
