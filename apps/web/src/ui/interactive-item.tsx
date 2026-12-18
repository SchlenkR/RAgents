import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "cn";
import { cardFrame } from "./card";
import { interactionStyle } from "./interaction";

export function InteractiveItem({ className, framed, render, ...props }: useRender.ComponentProps<"button"> & { framed?: boolean }) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">({ type: "button", className: cn("cursor-pointer border border-transparent select-none transition-colors aria-busy:bg-active-soft disabled:cursor-default aria-disabled:cursor-default", interactionStyle, framed && cardFrame, className) }, props),
    state: { slot: "interactive-item" },
  });
}
