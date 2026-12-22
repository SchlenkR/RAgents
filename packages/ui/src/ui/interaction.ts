export const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

/** The same ring on a row around a hidden native radio or checkbox. */
const hiddenInputRing = "has-[>input:focus-visible]:ring-2 has-[>input:focus-visible]:ring-ring has-[>input:focus-visible]:ring-offset-1 has-[>input:focus-visible]:ring-offset-background";

/** A chosen row or navigation entry. */
const rowSelection = "selected:bg-selected selected:text-selected-foreground selected:not-focus-visible:not-has-[>input:focus-visible]:[box-shadow:none] selected:hover:bg-selected-hover selected:hover:text-selected-foreground";

/** A pressed button, toggle or segment. */
export const pressedStyle = "selected:bg-fill-strong selected:text-foreground selected:not-focus-visible:[box-shadow:none] selected:hover:bg-fill-strong selected:hover:text-foreground";

export const iconOnlyStyle = "icon-only:border-0 icon-only:focus-visible:bg-hover icon-only:focus-visible:text-hover-foreground icon-only:selected:focus-visible:bg-fill-strong icon-only:selected:focus-visible:text-foreground";

const interactionBase = `${focusRing} hover:bg-hover hover:text-hover-foreground open:bg-hover open:text-hover-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50`;

export const interactionStyle = `${interactionBase} ${hiddenInputRing} ${rowSelection}`;

export const controlStyle = `${interactionBase} ${pressedStyle}`;

/** The shared surface of controls: a quiet fill; the transparent border keeps room for focus and error colors. */
export const filledControl = "border-transparent bg-fill";

export const filledHover = "hover:bg-fill-hover open:bg-fill-hover";

export const menuItemStyle = `border border-transparent ${interactionBase} focus-visible:ring-0 focus-visible:ring-offset-0 focus:bg-hover focus:text-hover-foreground data-highlighted:bg-hover data-highlighted:text-hover-foreground selected:font-medium`;
