import { CircleAlertIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui";

/** Composer notices need a tooltip so a long message never adds a row to the controls. */
export function ComposerNotice({ message, error = false }: { message: string; error?: boolean }) {
  return <Tooltip>
    <TooltipTrigger aria-label={message} className={error ? "text-destructive" : "text-warning"}
      render={<span className="flex flex-none cursor-help items-center" role={error ? "alert" : "status"} tabIndex={0} />}>
      <CircleAlertIcon aria-hidden className="size-4" />
    </TooltipTrigger>
    <TooltipContent role="tooltip">{message}</TooltipContent>
  </Tooltip>;
}
