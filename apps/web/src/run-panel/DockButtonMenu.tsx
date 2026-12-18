import { useRef, type ReactElement } from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { DropdownMenuItem } from "../ui";
import { MenuHeader } from "../ui/dropdown-menu";
import { dropdownPanelStyle } from "../ui/dropdown-panel";

export function DockButtonMenu({ children, destination, onMove }: {
  children: ReactElement;
  destination: "header" | "sidebar";
  onMove: () => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return <ContextMenu.Root>
    <ContextMenu.Trigger aria-haspopup="menu" onKeyDown={(event) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: rect.left, clientY: rect.bottom }));
      requestAnimationFrame(() => popup.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
    }} render={children} />
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-[110] outline-none">
        <ContextMenu.Popup className={`${dropdownPanelStyle} flex min-w-32 flex-col outline-none`} ref={popup}>
          <DropdownMenuItem onClick={onMove}>Move to {destination}</DropdownMenuItem>
          <MenuHeader heading="Window" />
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
