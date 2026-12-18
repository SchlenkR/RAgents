import { ListChecksIcon } from "lucide-react";
import type { WebPlugin } from "@ragents/web/PluginRegistry";
import { Badge } from "@ragents/web/ui";

export default function Checks() {
  return <ul aria-label="Checks" className="grid gap-1 overflow-auto p-2">
    {["Build", "Tests"].map((name) => <li key={name} className="flex items-center justify-between gap-2">
      {name}<Badge tone="success">Passed</Badge>
    </li>)}
  </ul>;
}

export const webPlugin = {
  id: "acme.checks",
  workspaceTabs: [
    { id: "acme.checks.results", label: "Checks", order: 10, Icon: ListChecksIcon, Panel: Checks },
  ],
} satisfies WebPlugin;
