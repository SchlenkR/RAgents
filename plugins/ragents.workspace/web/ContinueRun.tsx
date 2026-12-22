import { useRef, useState } from "react";
import { FolderInputIcon } from "lucide-react";
import type { InputBarEntry, InputBarEntryContext } from "@ragents/web/PluginRegistry";
import { rpc } from "@ragents/web/rpc";
import { runViewFrom } from "@ragents/web/run-view";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ragents/web/ui";
import { WORKSPACE_METADATA_ID, workspaceContracts } from "../contract";
import { workspaceMetadataFrom } from "./WorkspaceBinding";

interface ContinueRunProps {
  readonly runId: string;
  readonly workstation: { readonly id: string; readonly label: string; readonly folders: readonly string[] };
  /** Why the run cannot be copied right now. */
  readonly blocked: string | undefined;
  readonly openRun: (runId: string) => void;
}

const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);

const folderName = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

export function ContinueRun({ runId, workstation, blocked, openRun }: ContinueRunProps) {
  const [chosen, setChosen] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const request = useRef<{ readonly folder: string; readonly commandId: string }>(undefined);
  const { folders } = workstation;
  const folder = chosen !== undefined && folders.includes(chosen) ? chosen : folders[0]!;
  const continueInFolder = async () => {
    // A retry after a lost answer repeats the command and gets the copy that already exists.
    const current = request.current?.folder === folder ? request.current : { folder, commandId: crypto.randomUUID() };
    request.current = current;
    setPending(true);
    setError(undefined);
    try {
      const copy = await rpc.call(workspaceContracts.continueRun, { runId, commandId: current.commandId, client: workstation.id, path: folder });
      request.current = undefined;
      openRun(copy.runId);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
    }
  };
  return <div className="flex min-w-0 flex-col items-start gap-3 text-base wrap-anywhere">
    <p>A copy of this run with the whole conversation continues on the workstation {workstation.label}. This run stays unchanged on the server.</p>
    {folders.length > 1 && <Select disabled={pending} items={folders.map((entry) => ({ value: entry, label: folderName(entry) }))} onValueChange={(next) => { if (next !== null) setChosen(next); }} value={folder}>
      <SelectTrigger aria-label="Folder" className="min-w-0 max-w-full" size="sm"><SelectValue /></SelectTrigger>
      <SelectContent>{folders.map((entry) => <SelectItem key={entry} value={entry}><span className="whitespace-normal wrap-anywhere">{entry}</span></SelectItem>)}</SelectContent>
    </Select>}
    <p>{folder}</p>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button disabled={pending || blocked !== undefined} onClick={() => { void continueInFolder(); }} size="sm">Continue in a copy</Button>
      {blocked !== undefined && <span className="text-sm text-muted-foreground">{blocked}</span>}
    </div>
    {error !== undefined && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </div>;
}

/** Only in the main chat of the owner's run in its server folder, and only where the window has a workstation and can show the copy. */
export function continueRunEntry({ actorId, navigation, session }: InputBarEntryContext): InputBarEntry | undefined {
  const { workstation, session: { id, metadata } } = session;
  const { openRun } = navigation;
  if (!workstation || !openRun || runViewFrom(session.runView)?.primaryActorId !== actorId) return undefined;
  if (!workspaceMetadataFrom(metadata?.[WORKSPACE_METADATA_ID])?.continuable) return undefined;
  const { folders, label } = workstation;
  return {
    icon: <FolderInputIcon />,
    label: "Continue in this folder",
    summary: folders.length === 1 ? `${folderName(folders[0]!)} on ${label}` : `${folders.length} folders on ${label}`,
    summaryInHead: false,
    content: <ContinueRun
      blocked={session.running ? "The run is working. Wait until it is idle or stop it." : session.connected ? undefined : "Reconnect to continue this run."}
      key={workstation.id}
      openRun={openRun}
      runId={id}
      workstation={workstation}
    />,
  };
}
