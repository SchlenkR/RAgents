import { useEffect, useState } from "react";
import { Alert, AlertDescription, Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, Spinner } from "@ragents/web/ui";
import { rpc } from "@ragents/web/rpc";
import { actorProgramContracts, type ActorProgramStatus } from "@ragents/host/plugin-support/actor-programs/contract";
import { globalAppsContracts, type GlobalAppSummary } from "../contract";

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
const jsonClass = "max-h-64 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]";

function triggerSummary({ daily, weekly, interval, fileChange }: ActorProgramStatus["triggers"]) {
  const triggers = [
    daily && `Daily / ${daily.at} ${daily.timeZone ?? ""}`,
    weekly && `${weekly.days.join(", ")} / ${weekly.at} ${weekly.timeZone ?? ""}`,
    interval && `Every ${interval.everySeconds} seconds`,
    fileChange && `File changes in ${fileChange.folders.join(", ")}`,
  ].filter(Boolean);
  return triggers.join(" / ") || "No automatic triggers";
}

export function GlobalAppDetails({ app, runId, revision, writable, onClose }: { app: GlobalAppSummary; runId: string; revision: number; writable: boolean; onClose: () => void }) {
  const [details, setDetails] = useState<ActorProgramStatus>();
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void rpc.call(actorProgramContracts.status, { runId, actorId: app.actorId, logLimit: 100 }, { signal: controller.signal }).then((next) => {
      if (controller.signal.aborted) return;
      setDetails(next);
      setError(undefined);
    }).catch((caught) => { if (!controller.signal.aborted) setError(errorText(caught)); });
    return () => controller.abort();
  }, [app.actorId, runId, revision]);
  const remove = async () => {
    setRemoving(true);
    try { await rpc.call(globalAppsContracts.remove, { name: app.name }); onClose(); }
    catch (caught) { setError(errorText(caught)); setRemoving(false); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent scope="page" size="large" heading={app.name}>
      <DialogBody className="@container/details min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <DialogDescription>{app.description || "Global app details"}</DialogDescription>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {!details ? !error && <p role="status" className="flex items-center gap-2"><Spinner />Loading details...</p> : <>
          <dl className="grid grid-cols-1 gap-x-3 gap-y-1 [&>dt]:text-muted-foreground @[440px]/details:grid-cols-[130px_minmax(0,1fr)]">
            <dt>Triggers</dt><dd>{triggerSummary(details.triggers)}</dd>
            <dt>Timeout</dt><dd>{details.triggers.timeoutSeconds ?? 30} s</dd>
            <dt>Permissions</dt><dd><pre className={jsonClass}>{JSON.stringify(details.permissions)}</pre></dd>
            <dt>State</dt><dd><pre className={jsonClass}>{JSON.stringify(details.state)}</pre></dd>
          </dl>
          {details.sandbox === "process" && <p className="text-base text-muted-foreground">Process protection is active. File and HTTP permissions are enforced through server capabilities.</p>}
          {details.sandbox === "disabled" && <Alert variant="destructive"><AlertDescription>Process protection is disabled. Direct file and network access by this script is unrestricted.</AlertDescription></Alert>}
          <div><h3 className="mb-2 text-base font-medium">Log</h3>
            {details.log.length ? <ol className="max-h-80 space-y-1 overflow-auto">{details.log.map((line, index) => <li key={`${line.at}:${index}`} className="flex flex-wrap gap-x-2 whitespace-pre-wrap"><code className="text-muted-foreground">{line.at}</code><span className="text-primary">{line.level}</span>{line.text}</li>)}</ol> : <p className="text-base text-muted-foreground">No log yet.</p>}
            {details.droppedLogLines > 0 && <p className="mt-2 text-sm text-muted-foreground">{details.droppedLogLines} earlier log lines omitted.</p>}
          </div>
        </>}
      </DialogBody>
      <DialogFooter className="flex-row flex-wrap">{writable && <Button variant="destructive" disabled={removing} onClick={() => { void remove(); }}>{removing && <Spinner />}Remove</Button>}<Button className="ml-auto" variant="outline" onClick={onClose}>Close</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
