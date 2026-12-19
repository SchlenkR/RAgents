import { PopupHeader, type PopupHeading } from "./popup-header"
import * as React from "react"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { cn } from "cn"
import { dropdownPanelStyle } from "./dropdown-panel"

function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  heading, headerActions, closeLabel, closeRef, onCloseClick, children,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 8,
  anchor,
  collisionAvoidance,
  collisionPadding,
  container,
  keepMounted,
  dim = false,
  backdropClassName,
  ...props
}: PopoverPrimitive.Popup.Props & PopupHeading &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor" | "collisionAvoidance" | "collisionPadding"
  > & Pick<PopoverPrimitive.Portal.Props, "container" | "keepMounted"> & {
    /** Dims the rest of the page so the pop-out stands out; a click outside closes it. */
    dim?: boolean
    /** Places the dimming surface, for example only below the container the pop-out belongs to. */
    backdropClassName?: string
  }) {
  return (
    <PopoverPrimitive.Portal container={container} keepMounted={keepMounted}>
      {dim && (
        <PopoverPrimitive.Backdrop
          className={cn("fixed inset-0 z-[105] bg-backdrop transition-opacity duration-200 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0", backdropClassName)}
          data-slot="popover-backdrop"
        />
      )}
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        collisionAvoidance={collisionAvoidance}
        collisionPadding={collisionPadding}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-[110]"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            dropdownPanelStyle,
            "z-[110] flex w-72 origin-(--transform-origin) flex-col gap-3 max-h-(--available-height) max-w-(--available-width) overflow-auto outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        >
          {heading !== null && <PopupHeader heading={<PopoverTitle className="truncate">{heading ?? props["aria-label"] ?? "Details"}</PopoverTitle>}
            headerActions={headerActions} closeLabel={closeLabel} closeRef={closeRef} onCloseClick={onCloseClick}
            renderClose={(button) => onCloseClick ? button : <PopoverPrimitive.Close render={button} />} />}
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-base", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn("font-semibold", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: PopoverPrimitive.Description.Props) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
