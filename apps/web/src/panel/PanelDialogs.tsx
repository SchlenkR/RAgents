import { CheckIcon, FolderOpenIcon } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button, InteractiveItem, Dialog, DialogContent, Input, Label, ToggleGroup, ToggleGroupItem } from "../ui";
import { busyState } from "./connection-state";
import type { ConnectionKind, ConnectionView, PanelAction, PanelState } from "./contract";
import { LoginForm } from "./LoginForm";
import { WorkstationSecrets } from "./WorkstationSecrets";

const PROFILE_FILE = /^ragents\.config\.([a-z0-9]+(?:-[a-z0-9]+)*)\.ts$/;

/** A profile file is named ragents.config.<profile>.ts; its profile is the name the dialog suggests. */
export const profileNameOf = (profileFile: string): string =>
  PROFILE_FILE.exec(profileFile.split(/[/\\]/).pop() ?? "")?.[1] ?? "";

const fileNameOf = (profileFile: string): string => profileFile.split(/[/\\]/).pop() ?? profileFile;

function PanelDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <Dialog onOpenChange={(next) => { if (!next) onClose(); }} open>
    <DialogContent heading={title} scope="page" size="medium">
      <div className="@container/form grid min-h-0 grid-cols-1 gap-3 overflow-auto">{children}</div>
    </DialogContent>
  </Dialog>;
}

/** The confirmation before an action that cannot be undone: removing a server, deleting runs. */
export function ConfirmDialog({ title, confirmLabel, onConfirm, onClose, children }: {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return <PanelDialog onClose={onClose} title={title}>
    <p className="type-body text-muted-foreground [overflow-wrap:anywhere]">{children}</p>
    <div className="mt-1 flex flex-wrap justify-end gap-2">
      <Button onClick={onClose} size="sm" type="button" variant="ghost">Cancel</Button>
      <Button onClick={onConfirm} size="sm" type="button" variant="destructive">{confirmLabel}</Button>
    </div>
  </PanelDialog>;
}

/** Signing in to a server, the same dialog from the Start page and from the Servers page. */
export function LoginDialog({ connection, onClose, send }: { connection: ConnectionView; onClose: () => void; send: (action: PanelAction) => void }) {
  const demanded = connection.state.kind === "login-required" ? connection.state.mode : "password";
  const [mode, setMode] = useState<"password" | "token">(demanded);
  useEffect(() => { if (connection.state.kind === "connected") onClose(); }, [onClose, connection.state.kind]);
  return <PanelDialog onClose={onClose} title={`Sign in to ${connection.name}`}>
    <ToggleGroup aria-label="Sign-in method" size="sm" value={[mode]} onValueChange={([value]) => { if (value) setMode(value); }}>
      <ToggleGroupItem value="password">User</ToggleGroupItem>
      <ToggleGroupItem value="token">Access token</ToggleGroupItem>
    </ToggleGroup>
    <LoginForm busy={busyState(connection)} connection={connection} key={mode} mode={mode} onCancel={onClose} send={send} submitLabel="Sign in" />
  </PanelDialog>;
}

/** Creating and editing a server; editing sends update and so keeps the saved credentials. */
export function ConnectionDialog({ state, connection, onClose, send }: {
  state: PanelState;
  connection: ConnectionView | undefined;
  onClose: () => void;
  send: (action: PanelAction) => void;
}) {
  const [kind, setKind] = useState<ConnectionKind>(connection?.kind ?? "server");
  const [name, setName] = useState(connection?.name ?? "");
  const [url, setUrl] = useState(connection?.kind === "server" ? connection.address : "");
  const [profileFile, setProfileFile] = useState(connection?.kind === "profile" ? connection.address : "");
  const [sent, setSent] = useState<{ name: string; at: PanelState }>();
  const picked = state.pickedProfileFile;
  const settled = sent !== undefined && sent.at !== state;
  useEffect(() => {
    if (!picked) return;
    setKind("profile");
    setProfileFile(picked);
    setName((current) => current.trim() === "" ? profileNameOf(picked) : current);
  }, [picked]);
  useEffect(() => {
    if (!settled || sent === undefined) return;
    if (state.problem !== undefined) setSent(undefined);
    else if (state.connections.some((entry) => entry.name === sent.name)) onClose();
  }, [onClose, sent, settled, state]);
  const takeProfile = (file: string) => {
    setProfileFile(file);
    setName((current) => current.trim() === "" ? profileNameOf(file) : current);
  };
  const value = kind === "server" ? url : profileFile;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSent({ name: name.trim(), at: state });
    if (connection === undefined) send(kind === "server" ? { action: "addServer", name, url } : { action: "addProfile", name, profileFile });
    else send(kind === "server"
      ? { action: "updateServer", name: connection.name, newName: name, url }
      : { action: "updateProfile", name: connection.name, newName: name, profileFile });
  };
  return <PanelDialog onClose={onClose} title={connection ? `Edit ${connection.name}` : "New server"}>
    <form className="grid min-w-0 grid-cols-1 gap-3" onSubmit={submit}>
      <ToggleGroup aria-label="Server type" size="sm" value={[kind]} onValueChange={([value]) => { if (value) setKind(value); }}>
        <ToggleGroupItem value="server">Server</ToggleGroupItem>
        <ToggleGroupItem value="profile">Local profile</ToggleGroupItem>
      </ToggleGroup>
      <div className="form-row">
        <Label htmlFor="connection-name">Name</Label>
        <Input id="connection-name" onChange={(event) => setName(event.target.value)} placeholder={kind === "server" ? "Workshop" : "core"} value={name} />
        {kind === "profile" && <span className="type-meta text-muted-foreground @[360px]/form:col-start-2">taken from the file name, can be changed</span>}
      </div>
      {kind === "server"
        ? <div className="form-row"><Label htmlFor="connection-url">Address</Label><Input id="connection-url" onChange={(event) => setUrl(event.target.value)} placeholder="https://workshop.example.com" value={url} /></div>
        : <div className="form-row">
          <Label htmlFor="connection-profile-file">Profile file</Label>
          <div className="flex min-w-0 items-center gap-1">
            <Input aria-label="Profile file" className="min-w-0 flex-1 font-mono text-sm" id="connection-profile-file" onChange={(event) => setProfileFile(event.target.value)} placeholder="/home/user/project/ragents.config.core.ts" aria-description={profileFile} value={profileFile} />
            <Button className="flex-none" onClick={() => send({ action: "pickProfile" })} aria-label="Choose file ..." size="icon-sm" type="button" variant="ghost"><FolderOpenIcon /></Button>
          </div>
        </div>}
      {kind === "profile" && state.profileSuggestions.length > 0 && <div className="grid gap-1">
        <strong>Host folder</strong>
        <ul className="grid min-w-0 gap-1">
          {state.profileSuggestions.map((file) => <li className="min-w-0" key={file}>
            <InteractiveItem aria-pressed={profileFile === file} className="flex w-full min-w-0 items-center gap-2 rounded-md p-1 text-left" onClick={() => takeProfile(file)} type="button">
              <CheckIcon aria-hidden className={profileFile === file ? "size-4 shrink-0" : "invisible size-4 shrink-0"} />
              <span className="min-w-0 font-mono [overflow-wrap:anywhere]" aria-label={file}>{fileNameOf(file)}</span>
            </InteractiveItem>
          </li>)}
        </ul>
      </div>}
      {connection?.kind === kind && value.trim() === connection.address && <WorkstationSecrets connection={connection} send={send} />}
      {state.problem && <p className="type-body text-destructive [overflow-wrap:anywhere]" role="alert">{state.problem}</p>}
      <div className="mt-1 flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} size="sm" type="button" variant="ghost">Cancel</Button>
        <Button disabled={!name.trim() || !value.trim()} size="sm" type="submit">{connection ? "Save" : "Create"}</Button>
      </div>
    </form>
  </PanelDialog>;
}
