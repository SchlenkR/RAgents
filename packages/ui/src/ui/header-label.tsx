import type { ReactNode } from "react"
import { cn } from "cn"

export type HeaderLabelCollapse = "pages" | "environment" | "actions" | "status"

function ProcessingDot({ label }: { label?: string }) {
  return <span aria-hidden={!label} aria-label={label} className="size-1.5 flex-none rounded-full bg-active animate-fade-pulse motion-reduce:animate-none" role={label ? "status" : undefined} />
}

/** Actions start as icons. Other labels give way as space runs out. */
function HeaderLabel({ children, className, collapse = "actions", working }: { children: ReactNode; className?: string; collapse?: HeaderLabelCollapse; working?: boolean }) {
  return <>
    <span className={cn("min-w-0 truncate data-collapsed:sr-only", className)} data-collapsed={collapse === "actions" ? "" : undefined} data-header-label={collapse}>{children}</span>
    {working && <ProcessingDot />}
  </>
}

export { HeaderLabel, ProcessingDot }
