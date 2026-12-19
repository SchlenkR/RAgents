import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"
import { controlRadius, controlSizes, type ControlSize } from "./control-size"
import { filledControl } from "./interaction"

function Input({ className, type, size = "default", ...props }: Omit<React.ComponentProps<"input">, "size"> & { size?: ControlSize | number }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-size={typeof size === "number" ? "default" : size}
      size={typeof size === "number" ? size : undefined}
      className={cn(
        "w-full min-w-0 border px-2.5 py-0 transition-[color,background-color,border-color,box-shadow] outline-none hover:bg-fill-hover focus-visible:bg-fill file:inline-flex file:h-full file:border-0 file:bg-transparent file:text-base file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        filledControl,
        controlSizes[typeof size === "number" ? "default" : size],
        controlRadius[typeof size === "number" ? "default" : size],
        className
      )}
      {...props}
    />
  )
}

export { Input }
