import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { controlStyle, filledControl, filledHover, iconOnlyStyle } from "./interaction"
import { controlSizes } from "./control-size"

const toggleVariants = cva(
  controlStyle + " " + iconOnlyStyle + " group/toggle border border-transparent inline-flex items-center justify-center gap-1 rounded-lg text-base font-medium whitespace-nowrap transition-all outline-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: `${filledControl} ${filledHover}`,
      },
      size: {
        xs: controlSizes.xs + " min-w-(--control-height) rounded-[min(var(--radius-md),10px)] px-2 [&_svg:not([class*='size-'])]:size-3",
        default:
          controlSizes.default + " min-w-(--control-height) px-2.5",
        sm: controlSizes.sm + " min-w-(--control-height) px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: controlSizes.lg + " min-w-(--control-height) px-2.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
