import { useEffect, useRef, useState } from "react";
import type { TitleModelSelection, TitleModelSettings as Settings } from "../../server/src/title-settings-contract";
import { useAccess } from "./AccessContext";
import { Alert, AlertDescription, Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui";
import { SettingRow } from "@ragents/ui/ui/setting-row.tsx";
import { modelFieldsClass } from "./product/ModelPickers";
import { requestTitleModelSettings, titleModelOptions, titleModelSettingsChangedEvent, titleSelectionFromKey, titleSelectionKey } from "./title-model-settings";

type LoadState = { status: "loading" } | { status: "failed"; error: string } | { status: "ready"; settings: Settings };
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const noteClasses = "text-muted-foreground";

export function TitleModelSettings() {
  const access = useAccess();
  const readable = access.can("settings.read");
  const writable = access.can("settings.write");
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [draft, setDraft] = useState<TitleModelSelection | null>();
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [retry, setRetry] = useState(0);
  const dirty = state.status === "ready" && draft !== undefined && titleSelectionKey(draft) !== titleSelectionKey(state.settings.selection);

  useEffect(() => {
    const refresh = () => {
      if (!dirty && !saving.current) { setState({ status: "loading" }); setRetry((value) => value + 1); }
    };
    window.addEventListener(titleModelSettingsChangedEvent, refresh);
    return () => window.removeEventListener(titleModelSettingsChangedEvent, refresh);
  }, [dirty]);

  useEffect(() => {
    if (!readable) return;
    const controller = new AbortController();
    void requestTitleModelSettings({ signal: controller.signal }).then((settings) => {
      if (controller.signal.aborted) return;
      setState({ status: "ready", settings });
      setDraft(settings.selection);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setState({ status: "failed", error: messageOf(cause) });
    });
    return () => controller.abort();
  }, [readable, retry]);

  if (!readable) return null;
  if (state.status === "failed") return <Alert className="grid justify-items-start gap-2" variant="destructive">
    <AlertDescription>{state.error}</AlertDescription>
    <Button variant="outline" onClick={() => { setState({ status: "loading" }); setRetry((value) => value + 1); }}>Reload</Button>
  </Alert>;
  if (state.status !== "ready" || draft === undefined) return <p className={noteClasses} role="status">Loading title settings ...</p>;
  const { settings } = state;
  const save = async () => {
    if (!writable || saving.current || !dirty) return;
    saving.current = true;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await requestTitleModelSettings({ selection: draft });
      setState({ status: "ready", settings: saved });
      setDraft(saved.selection);
      setNotice(saved.selection === null ? "Automatic titles are turned off." : "Model saved for the next automatic titles.");
      window.dispatchEvent(new Event(titleModelSettingsChangedEvent));
    } catch (cause) { setError(messageOf(cause)); }
    finally { saving.current = false; setPending(false); }
  };

  const unavailable = draft !== null && !settings.models.some((model) => model.provider === draft.provider && model.id === draft.model);
  const options = titleModelOptions(settings.models, settings.selection);
  return <form aria-label="Model for automatic titles" className="grid min-w-0 gap-1" onSubmit={(event) => {
    event.preventDefault();
    void save();
  }}>
    <SettingRow label="Titles" description="Creates short titles from the first task. Applies to future titles.">
      <div className={modelFieldsClass}>
        <Select disabled={!writable || pending} items={options} value={titleSelectionKey(draft)} onValueChange={(key) => {
          if (key === null || key === titleSelectionKey(draft)) return;
          setDraft(titleSelectionFromKey(key, settings.models));
          setError(undefined);
          setNotice(undefined);
        }}>
          <SelectTrigger aria-label="Model" className="w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button className="justify-self-end" size="sm" disabled={!writable || pending || !dirty || unavailable} type="submit">{pending ? "Saving ..." : "Save"}</Button>
      </div>
    </SettingRow>
    {settings.models.length === 0 && draft === null && <p className={noteClasses}>This profile offers no model for automatic titles.</p>}
    {unavailable && <p className="text-destructive" role="alert">The stored title model is no longer configured. Choose another model or turn automatic titles off, then save. Until then, titles stay as they are.</p>}
    {!writable && <p className={noteClasses}>You have read access to these settings.</p>}
    <div className="flex flex-wrap items-center justify-end gap-3 empty:hidden">
      {dirty && <Button size="sm" variant="outline" disabled={pending} onClick={() => {
        setDraft(settings.selection); setError(undefined); setNotice(undefined);
      }}>Discard changes</Button>}
      <span className={`${noteClasses} empty:hidden`} role="status">{notice ?? (dirty ? "Unsaved changes" : "")}</span>
    </div>
    {error && <p className="text-destructive" role="alert">{error}</p>}
  </form>;
}
