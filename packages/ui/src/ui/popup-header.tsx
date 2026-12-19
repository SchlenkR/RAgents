import type { ReactElement, ReactNode, Ref } from "react";
import { XIcon } from "lucide-react";
import { Button } from "./button";

export interface PopupHeading {
  heading?: ReactNode;
  headerActions?: ReactNode;
  closeLabel?: string;
  closeRef?: Ref<HTMLButtonElement>;
  onCloseClick?: () => void;
}

export function PopupHeader({ heading, headerActions, closeLabel = "Close", closeRef, onCloseClick, renderClose }: PopupHeading & {
  renderClose?: (button: ReactElement) => ReactNode;
}) {
  const close = <Button aria-label={closeLabel} onClick={onCloseClick} ref={closeRef} size="icon-sm" variant="ghost"><XIcon /></Button>;
  return <div data-slot="popup-header" className="order-first flex min-h-7 min-w-0 flex-none items-center gap-2 has-data-[slot=tabs-list]:-mx-2 has-data-[slot=tabs-list]:-mt-2 has-data-[slot=tabs-list]:border-b has-data-[slot=tabs-list]:border-border has-data-[slot=tabs-list]:px-2 has-data-[slot=tabs-list]:pt-1">
    <div className="mr-auto min-w-0 truncate font-semibold">{heading}</div>
    {headerActions != null && <div className="flex min-w-0 flex-1 items-center justify-end gap-1">{headerActions}</div>}
    {renderClose?.(close)}
  </div>;
}
