import { cn } from "cn";
import { Button } from "../ui";
import type { ConnectionView, PanelAction } from "./contract";

export function WorkstationSecrets({ connection, send, className }: {
  connection: ConnectionView;
  send: (action: PanelAction) => void;
  className?: string;
}) {
  if (!connection.workstationSecrets?.length) return null;
  return <div className={cn("@container/secrets grid min-w-0 grid-cols-1 gap-1", className)}>
    <strong>Workstation secrets</strong>
    <ul className="grid min-w-0 gap-1 @max-[400px]/secrets:entry-list @max-[400px]/secrets:gap-0">
      {connection.workstationSecrets.map(({ name, label, set, url }) => {
        const target = { connection: connection.name, name };
        return <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_5rem] items-center gap-1 @[400px]/secrets:grid-cols-[minmax(0,1fr)_5rem_13rem]" key={name}>
          <span className="min-w-0 [overflow-wrap:anywhere]" aria-description={name}>{label}</span>
          <span className={set ? "text-muted-foreground" : "text-warning"}>{set ? "set" : "missing"}</span>
          <div className="col-span-full flex flex-wrap items-center gap-1 @[400px]/secrets:col-auto">
            <Button aria-label={`Set ${label}`} className="px-1" onClick={() => send({ action: "setWorkstationSecret", ...target })} size="xs" type="button" variant="secondary">Set</Button>
            {set && <Button aria-label={`Remove ${label}`} className="px-1" onClick={() => send({ action: "removeWorkstationSecret", ...target })} size="xs" type="button" variant="ghost">Remove</Button>}
            {url && <Button aria-label={`Open page for ${label}`} className="px-1" onClick={() => send({ action: "openSecretPage", ...target })} size="xs" type="button" variant="ghost">Open page</Button>}
          </div>
        </li>;
      })}
    </ul>
  </div>;
}
