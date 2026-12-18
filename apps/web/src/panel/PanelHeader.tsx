import type { ReactNode } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "../ui";
import type { PanelAction } from "./contract";

export function PanelHeader({ title, send, children }: { title: string; children?: ReactNode; send: (action: PanelAction) => void }) {
  return <div className="flex flex-wrap items-center gap-1">
    <Button aria-label="Back to home" onClick={() => send({ action: "page", page: "start" })} size="icon-sm" variant="ghost"><ArrowLeftIcon /></Button>
    <h1 className="min-w-0 flex-1 text-base font-semibold">{title}</h1>
    {children}
  </div>;
}
