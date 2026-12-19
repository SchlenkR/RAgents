import { useSyncExternalStore } from "react";
import { useAccess } from "./AccessContext";
import { ChoiceToggle, PaletteChoices, SchemeToggle } from "./AppearanceControls";
import { useChoice } from "./appearance";
import { appearanceChoices } from "@ragents/ui/appearance-options.ts";
import { useRunPanelHost } from "./run-panel/host";
import { settingsPageClass, settingsPageTitleClass } from "./settings-page";
import { getThemeStore } from "./theme";
import { ToggleGroup, ToggleGroupItem } from "./ui";
import { SettingRow } from "@ragents/ui/ui/setting-row.tsx";
import { getZoomStore, parseZoom, zoomSteps } from "./zoom";

const choiceRows = [
  { id: "corners", description: "Corner radius of controls, cards and panels." },
  { id: "codeStyle", description: "Code inside a sentence, on a tinted background or as an outlined chip." },
  { id: "density", description: "Padding of the rows in tables and lists." },
  { id: "timestampAlign", description: "Side of the conversation for chat timestamps." },
  { id: "timestampGap", description: "Space above the timestamp in pixels." },
  { id: "timestampIndent", description: "Distance from the selected edge in pixels." },
] as const;

export function ThemeSettings() {
  const access = useAccess();
  const store = getThemeStore();
  const { preference, appearance, error } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const writable = access.can("settings.write");
  const host = useRunPanelHost();
  const errors = [error, useChoice("palette").error, useChoice("codeStyle").error, useChoice("corners").error, useChoice("density").error,
    useChoice("timestampAlign").error, useChoice("timestampGap").error, useChoice("timestampIndent").error];
  return <div className={settingsPageClass}>
    <section aria-labelledby="palette-settings-title" className="grid gap-1">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className={settingsPageTitleClass} id="palette-settings-title">Palette</h3>
        <SchemeToggle writable={writable} />
      </div>
      <PaletteChoices labelledBy="palette-settings-title" scheme={appearance} writable={writable} />
    </section>
    <section aria-labelledby="shape-settings-title">
      <h3 className={settingsPageTitleClass} id="shape-settings-title">Shape and spacing</h3>
      <div className="entry-list">
        {choiceRows.map((row) => <SettingRow key={row.id} label={appearanceChoices[row.id].label} description={row.description}>
          <ChoiceToggle id={row.id} writable={writable} />
        </SettingRow>)}
        {host.kind === "browser" && <ZoomSettings />}
      </div>
    </section>
    <div className="grid gap-1 text-muted-foreground">
      <p role="status">
        {preference === "system" ? `Follows ${host.kind === "vscode" ? "VS Code" : "the system setting"}, which is currently ${appearance}.` : `The ${appearance} scheme is active.`}
        {" "}Changes apply immediately and are saved {host.kind === "vscode" ? "in the RAgents settings in VS Code" : "in this browser"}.
      </p>
      {host.kind === "vscode" && <p>In VS Code, the setting ragents.zoom scales the interface.</p>}
      {!writable && <p>With your permissions, the appearance is read-only.</p>}
      {errors.map((message) => message && <p className="text-destructive" key={message} role="alert">{message}</p>)}
    </div>
  </div>;
}

function ZoomSettings() {
  const store = getZoomStore();
  const { zoom, error } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <SettingRow label="Zoom" description="Scales the whole interface including mini-apps. Saved in this browser.">
    <ToggleGroup aria-label="Zoom" className="h-auto max-w-full flex-wrap" size="sm" value={[String(zoom)]}
      onValueChange={([value]) => { if (value) store.setZoom(parseZoom(value)); }}>
      {zoomSteps.map((step) => <ToggleGroupItem className="h-auto shrink-0 @max-[720px]/setting:px-0.5" key={step} value={String(step)}>{step}%</ToggleGroupItem>)}
    </ToggleGroup>
    {error && <p className="text-destructive" role="alert">{error}</p>}
  </SettingRow>;
}
