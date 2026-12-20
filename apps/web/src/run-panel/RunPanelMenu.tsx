import type { ReactNode, Ref } from "react";
import { createPortal } from "react-dom";
import { MenuIcon, PinIcon } from "lucide-react";
import { BadgeDisplayProvider, Button, cn, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui";

export interface RunMenuView {
  readonly id: string;
  readonly title: string;
  readonly icon: ReactNode;
  readonly open: boolean;
  /** A marker such as a workspace tab's Badge: a dot on the button, in full beside the entry. */
  readonly badge?: ReactNode;
}

/** The menu at the right end of the run header with every view that has no button of its own there; without a `container` it stands in place, with null it waits for one. */
export function RunPanelMenu({ container, dropping = false, onMoveToHeader, onPick, onPointerDownCapture, ref, views }: {
  container?: HTMLElement | null;
  dropping?: boolean;
  onMoveToHeader?: (id: string) => void;
  onPick: (id: string) => void;
  onPointerDownCapture?: () => void;
  ref?: Ref<HTMLDivElement>;
  views: readonly RunMenuView[];
}) {
  const menu = <div className="relative ml-auto flex flex-none self-center" data-run-menu={dropping ? "drop" : ""} onPointerDownCapture={onPointerDownCapture} ref={ref}>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Views" render={<Button className={cn(dropping && "bg-primary/20 ring-2 ring-inset ring-primary")} size="icon-lg" variant="ghost" />}><MenuIcon /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        {views.map((view) => <div className="flex items-center" key={view.id} role="presentation">
          <DropdownMenuCheckboxItem checked={view.open} className="min-w-0 flex-1" closeOnClick data-run-menu-view={view.id} onClick={() => onPick(view.id)}>
            {view.icon}<span className="truncate">{view.title}</span>{view.badge !== undefined && <span className="ml-auto flex pl-3">{view.badge}</span>}
          </DropdownMenuCheckboxItem>
          {onMoveToHeader && <DropdownMenuItem aria-label={`Move ${view.title} to header`} className="flex-none text-muted-foreground" onClick={() => onMoveToHeader(view.id)}><PinIcon /></DropdownMenuItem>}
        </div>)}
      </DropdownMenuContent>
    </DropdownMenu>
    {views.map((view) => view.badge !== undefined && <span className="pointer-events-none absolute top-1 right-1" key={view.id}><BadgeDisplayProvider value="dot">{view.badge}</BadgeDisplayProvider></span>)}
  </div>;
  if (container === undefined) return menu;
  return container && createPortal(menu, container);
}
