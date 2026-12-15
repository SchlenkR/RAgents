import { useAccess } from "@ragents/web/AccessContext";
import { Button, Spinner } from "@ragents/web/ui";
import { ComposerNotice } from "@ragents/web/chat/ComposerNotice";
import { ModelPickers } from "@ragents/web/product/ModelPickers";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { thinkingLabel } from "@ragents/web/lib/labels";
import { modelSettingsStore } from "./model-settings";
import type { OverseerModelSelection } from "../contract";

export function useModelSettings(active = true) {
  const state = useSyncExternalStore(modelSettingsStore.subscribe, modelSettingsStore.read);
  useEffect(() => { if (active) void modelSettingsStore.load(); }, [active]);
  return state;
}

const selectionKey = (provider: string, model: string) => JSON.stringify([provider, model]);

const formNoteClass = "text-base text-muted-foreground";
const errorClass = "flex flex-wrap items-center gap-2 text-base text-destructive";

/** In the toolbar the pickers share a row with the actions; in Settings they lay out like the run defaults, with the note above full-width pickers. */
export function ModelSettings({ active = true, compact = false, disabled = false, actions }: { active?: boolean; compact?: boolean; disabled?: boolean; actions?: ReactNode }) {
  const access = useAccess();
  const readable = access.can("ragents.overseer.read");
  const writable = access.can("ragents.overseer.write") && access.can("settings.write");
  const state = useModelSettings(active && readable);
  const settings = state.settings;
  const model = settings?.models.find((entry) => entry.id === settings.model && entry.provider === settings.provider);
  const unavailable = settings && !model?.thinking.includes(settings.thinking);
  const save = (selection: OverseerModelSelection) => { void modelSettingsStore.save(selection).catch(() => {}); };
  const storedOption = settings && !model ? [{ value: selectionKey(settings.provider, settings.model), label: `${settings.provider}/${settings.model}${compact ? "" : " (unavailable)"}` }] : [];
  const modelOptions = [...storedOption, ...settings?.models.map((entry) => ({ value: selectionKey(entry.provider, entry.id), label: entry.label })) ?? []];
  const thinkingOptions = model?.thinking.map((level) => ({ value: level, label: thinkingLabel(level) })) ?? [];
  if (!readable) return null;
  const saving = state.status === "saving";
  const loading = state.status === "loading";
  const reload = () => { void modelSettingsStore.load(); };
  const pickers = settings ? <ModelPickers appearance={compact ? "composer" : "form"} disabled={!writable || disabled || saving}
    model={selectionKey(settings.provider, settings.model)} models={modelOptions}
    onModel={(key) => {
      const next = settings.models.find((entry) => selectionKey(entry.provider, entry.id) === key);
      if (!next) return;
      const thinking = next.thinking.includes(settings.thinking) ? settings.thinking : next.thinking[0];
      if (!thinking) throw new Error("No reasoning level is configured for the model");
      save({ provider: next.provider, model: next.id, thinking });
    }}
    onReasoning={(thinking) => save({ provider: settings.provider, model: settings.model, thinking: thinking as typeof settings.thinking })}
    reasoning={thinkingOptions} reasoningValue={settings.thinking} />
    : null;
  const notice = "The stored selection is no longer configured. Choose another one so the global coordinator can answer.";
  if (compact) return (
    <section aria-label="Model of the global coordinator" className="flex min-w-0 flex-auto items-center gap-1">
      {pickers}
      {(loading || saving) && <Spinner aria-label={saving ? "Saving model" : "Loading models"} className="flex-none" />}
      {state.error || unavailable ? <ComposerNotice error message={state.error || notice} /> : null}
      {state.error && <Button aria-label="Reload models" onClick={reload} size="icon-sm" variant="ghost"><RefreshCwIcon /></Button>}
      {actions}
    </section>
  );
  return (
    <section aria-label="Model of the global coordinator" className="grid min-w-0 gap-4">
      {settings && !unavailable && <p className={formNoteClass} role="status">{saving ? "Saving ..." : "Applies from the next answer on. The conversation history is kept."}</p>}
      {pickers}
      {!settings && loading && <p className={formNoteClass} role="status">Loading models ...</p>}
      {unavailable && <p className={errorClass} role="alert">{notice}</p>}
      {actions}
      {state.error && <div className={errorClass} role="alert">
        <span>{state.error}</span>
        <Button onClick={reload} variant="outline">Reload</Button>
      </div>}
    </section>
  );
}
