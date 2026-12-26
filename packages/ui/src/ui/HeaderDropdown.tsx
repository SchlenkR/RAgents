import { useState, type ComponentProps, type ReactElement, type ReactNode, type Ref } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

type DropdownAnchor = HTMLElement | { contextElement: HTMLElement; getBoundingClientRect: () => DOMRect };
// The whole header stays bright and usable, so every header control looks and works alike; only what lies below it dims.
const belowHeader = "absolute inset-x-0 top-full bottom-auto h-screen";

export function HeaderDropdown({ open, onOpenChange, label, heading, headerActions, trigger, anchor, children, id, initialFocus, keepMounted, role = "dialog", variant = "default", align, ref }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  heading?: ReactNode;
  headerActions?: ReactNode;
  trigger?: ReactElement;
  anchor?: () => DropdownAnchor | null;
  children: ReactNode;
  id?: string;
  initialFocus?: ComponentProps<typeof PopoverContent>["initialFocus"];
  keepMounted?: boolean;
  role?: "dialog" | "region";
  variant?: "default" | "chat" | "search" | "menu";
  /** The anchor edge the panel lines up with; by default the trigger's side of the header. */
  align?: "start" | "end";
  ref?: Ref<HTMLDivElement>;
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const element = () => {
    const target = anchor?.() ?? button;
    return target && "contextElement" in target ? target.contextElement : target;
  };
  const boundary = () => {
    const target = anchor?.() ?? button;
    if (variant !== "default") return target;
    return target && "contextElement" in target ? target : target?.closest("header") ?? target;
  };
  const header = element()?.closest("header") ?? undefined;
  const side = (): "start" | "end" => {
    if (variant !== "default") return "start";
    const target = button ?? element();
    if (!target) return "end";
    const bounds = target.getBoundingClientRect();
    const frame = target.closest("header")?.getBoundingClientRect();
    return bounds.left + bounds.width / 2 < (frame?.left ?? 0) + (frame?.width ?? window.innerWidth) / 2 ? "start" : "end";
  };
  const width = variant === "menu" ? "w-[min(420px,var(--available-width))]"
    : variant === "search" ? "w-[min(1200px,var(--available-width))]"
    : variant !== "default" ? "w-[min(800px,var(--available-width))]"
    : "w-[min(800px,max(320px,calc(var(--anchor-width)-16px)),var(--available-width))]";
  return <Popover modal={false} onOpenChange={(next, details) => {
    const target = anchor?.();
    if (!trigger && target instanceof HTMLElement && details.reason === "outside-press" && details.event.target instanceof Node && target.contains(details.event.target)) return;
    onOpenChange(next);
  }} open={open}>
    {trigger && <PopoverTrigger ref={setButton} render={trigger} />}
    <PopoverContent align={align ?? side()} alignOffset={variant === "default" ? 8 : 0} anchor={boundary} aria-label={label}
      className={`@container/header-dropdown min-h-0 min-w-0 max-h-(--header-dropdown-height) overflow-hidden [--popout-body-width:100cqw] [--popout-body-height:calc(var(--header-dropdown-height)_-_3.25rem)] ${width} ${variant === "chat"
        ? "h-(--header-dropdown-height) [--header-dropdown-height:min(max(calc(var(--ragents-viewport-height,100dvh)*0.8),320px),var(--available-height))]"
        : "[--header-dropdown-height:min(calc(var(--ragents-viewport-height,100dvh)*0.7),560px,var(--available-height))]"}`}
      heading={variant === "search" || variant === "menu" ? null : heading ?? label} headerActions={headerActions} closeLabel={`Close ${label.toLowerCase()}`}
      collisionAvoidance={variant === "chat" ? { side: "none", align: "shift" } : undefined}
      backdropClassName={header ? belowHeader : undefined} collisionPadding={8} container={header} data-slot="header-dropdown" dim
      finalFocus={trigger ? undefined : () => element() ?? true}
      id={id} initialFocus={initialFocus} keepMounted={keepMounted} ref={ref} role={role} side="bottom">
      <div className={`-mx-2 -my-1 flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto px-2 py-1 [overflow-wrap:anywhere] ${variant === "chat" ? "flex-1" : ""}`}>
        {children}
      </div>
    </PopoverContent>
  </Popover>;
}
