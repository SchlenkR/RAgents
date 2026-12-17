import { cn } from "cn";
import { Button } from "../ui";
import type { ConnectionView, PanelAction } from "./contract";

export function WorkstationSecrets({ connection, send, className }: {
  connection: ConnectionView;
  send: (action: PanelAction) => void;
  className?: string;
}) {
  if (!connection.workstationSecrets?.length) return null;
  return <ul className={cn("grid min-w-0 grid-cols-1 gap-1", className)}>
    {connection.workstationSecrets.map(({ name, label, set, url }) => {
      const target = { connection: connection.name, name };
      return <li className="flex items-center gap-1 type-meta" key={name}>
        <span className="min-w-0 flex-1 truncate" aria-description={name}>{label}</span>
        <span className={set ? "text-muted-foreground" : "text-warning"}>{set ? "set" : "missing"}</span>
        <Button aria-label={`Set ${label}`} className="px-1" onClick={() => send({ action: "setWorkstationSecret", ...target })} size="xs" type="button" variant="secondary">Set</Button>
        {set && <Button aria-label={`Remove ${label}`} className="px-1" onClick={() => send({ action: "removeWorkstationSecret", ...target })} size="xs" type="button" variant="ghost">Remove</Button>}
        {url && <Button aria-label={`Open page for ${label}`} className="px-1" onClick={() => send({ action: "openSecretPage", ...target })} size="xs" type="button" variant="ghost">Open page</Button>}
      </li>;
    })}
  </ul>;
}
