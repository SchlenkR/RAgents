import { useEffect, useRef, useState } from "react";
import { useAccess } from "../AccessContext";
import { Alert, AlertAction, AlertDescription, Button } from "../ui";
import { SettingRow } from "@ragents/ui/ui/setting-row.tsx";
import { ModelPickers } from "./ModelPickers";
import { thinkingLabel } from "../lib/labels";
import type { ProductModelDraft, ProductModelSettings as Settings } from "@ragents/host/plugin-support/product-model-settings-contract";
import { modelDraftOf, requestProductModelSettings, unavailableModelDefaults } from "./model-settings";
import { modelDefaultsChangedEvent } from "../model-settings-events";

type LoadState = { status: "loading" } | { status: "failed"; error: string }
  | { status: "ready"; settings: Settings };
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

const noteClass = "text-base text-muted-foreground";

export function ProductModelSettings({ pluginId }: { pluginId: string }) {
  const access = useAccess();
  const readable = access.can("settings.read");
  const writable = access.can("settings.write");
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [draft, setDraft] = useState<ProductModelDraft>();
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [retry, setRetry] = useState(0);
  const dirty = state.status === "ready" && draft !== undefined
    && JSON.stringify(draft) !== JSON.stringify(modelDraftOf(state.settings));
  useEffect(() => {
    const refresh = () => { if (!dirty && !saving.current) setRetry((value) => value + 1); };
    window.addEventListener(modelDefaultsChangedEvent, refresh);
    return () => window.removeEventListener(modelDefaultsChangedEvent, refresh);
  }, [dirty]);
  useEffect(() => {
    if (!readable) return;
    const controller = new AbortController();
    void requestProductModelSettings(pluginId, { signal: controller.signal }).then((settings) => {
      if (controller.signal.aborted) return;
      setState({ status: "ready", settings });
      setDraft(modelDraftOf(settings));
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setState({ status: "failed", error: messageOf(cause) });
    });
    return () => controller.abort();
  }, [pluginId, readable, retry]);

  if (!readable) return null;
  if (state.status === "failed") return <Alert variant="destructive">
    <AlertDescription>{state.error}</AlertDescription>
    <AlertAction><Button onClick={() => setRetry((value) => value + 1)} size="sm" variant="outline">Reload</Button></AlertAction>
  </Alert>;
  if (state.status !== "ready" || !draft) return <p role="status">Loading model defaults ...</p>;
  const { settings } = state;
  const unavailable = unavailableModelDefaults(settings, draft);
  const change = (name: string, model: string, thinking: ProductModelDraft["profiles"][number]["thinking"]) => {
    setDraft({ profiles: draft.profiles.map((profile) => profile.name === name ? { ...profile, model, thinking } : profile) });
    setError(undefined);
    setNotice(undefined);
  };
  const save = async () => {
    if (!writable || saving.current || !dirty || unavailable.length > 0) return;
    saving.current = true;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await requestProductModelSettings(pluginId, { draft });
      setState({ status: "ready", settings: saved });
      setDraft(modelDraftOf(saved));
      setNotice("Defaults saved. They apply to new actors and runs that have not started yet.");
      window.dispatchEvent(new Event(modelDefaultsChangedEvent));
    } catch (cause) { setError(messageOf(cause)); }
    finally { saving.current = false; setPending(false); }
  };
  return <form className="grid min-w-0 gap-1" aria-label="Model defaults for new runs and agents" onSubmit={(event) => {
    event.preventDefault();
    void save();
  }}>
    <div className="entry-list">
      {settings.profiles.map((profile) => {
        const value = draft.profiles.find((entry) => entry.name === profile.name)!;
        const metadata = settings.models.find((model) => model.provider === profile.provider && model.id === value.model);
        const offeredModels = settings.models.filter((model) => model.provider === profile.provider).map((model) => ({ value: model.id, label: model.label }));
        const modelOptions = [...(!metadata ? [{ value: value.model, label: `${profile.provider}/${value.model} (unavailable)` }] : []), ...offeredModels];
        const thinkingOptions = [
          ...(!metadata?.thinking.includes(value.thinking) ? [{ value: value.thinking, label: `${value.thinking} (unavailable)` }] : []),
          ...metadata?.thinking.map((thinking) => ({ value: thinking, label: thinkingLabel(thinking) })) ?? [],
        ];
        const label = profile.label ?? profile.name;
        return <fieldset className="min-w-0" key={profile.name} disabled={!writable || pending}>
          <legend className="sr-only">{label}</legend>
          <SettingRow label={label} description={profile.description}>
            <ModelPickers appearance="form" disabled={!writable || pending} model={value.model} models={modelOptions}
              onModel={(model) => {
                const next = settings.models.find((entry) => entry.id === model && entry.provider === profile.provider);
                if (!next) return;
                const thinking = next.thinking.includes(value.thinking) ? value.thinking : next.thinking[0]!;
                change(profile.name, model, thinking);
                if (thinking !== value.thinking) setNotice(`The available reasoning level ${thinkingLabel(thinking)} was chosen for ${profile.label ?? profile.name}. Check it before saving.`);
              }}
              onReasoning={(thinking) => {
                const level = metadata?.thinking.find((entry) => entry === thinking);
                if (level) change(profile.name, value.model, level);
              }}
              reasoning={thinkingOptions} reasoningValue={value.thinking} />
          </SettingRow>
          {unavailable.some((entry) => entry.name === profile.name) && <p className="mt-1 text-base text-destructive" role="alert">The choice {profile.provider}/{value.model} with thinking level {value.thinking} is no longer configured for {profile.name}. Choose an offered model and reasoning level.</p>}
        </fieldset>;
      })}
    </div>
    {unavailable.length > 0 && <p className="text-base text-destructive" role="alert">Choose a valid model and reasoning level for every affected agent before saving: {unavailable.map((profile) => profile.name).join(", ")}.</p>}
    {!writable && <p className={noteClass}>You have read access to these settings.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <p className="flex-[1_1_260px] text-muted-foreground">Existing actors keep their model. Explicit run choices take precedence.</p>
      <Button size="sm" type="submit" disabled={!writable || pending || !dirty || unavailable.length > 0}>{pending ? "Saving ..." : "Save defaults"}</Button>
      {dirty && <Button size="sm" disabled={pending} variant="outline" onClick={() => {
        setDraft(modelDraftOf(settings)); setError(undefined); setNotice(undefined);
      }}>Discard changes</Button>}
      <span className={`${noteClass} basis-full empty:hidden`} role="status">{notice ?? (dirty ? "Unsaved changes" : "")}</span>
    </div>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </form>;
}
