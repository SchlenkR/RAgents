import { Radio } from "@base-ui/react/radio";
import { useSyncExternalStore } from "react";
import { PaletteIcon } from "lucide-react";
import { useAccess } from "./AccessContext";
import { getChoiceStore, useChoice } from "./appearance";
import { appearanceChoices, isAppearanceValue, paletteOptions, type AppearanceChoiceId, type ChoiceOption } from "./appearance-options";
import { getThemeStore, parseThemePreference, themeOptions, type ResolvedTheme } from "./theme";
import { Button, Popover, PopoverContent, PopoverTrigger, RadioGroup, ToggleGroup, ToggleGroupItem, cn } from "./ui";
import { SettingRow } from "./ui/setting-row";
import { focusRing } from "./ui/interaction";

export function SchemeToggle({ writable, className }: { writable: boolean; className?: string }) {
  const store = getThemeStore();
  const { preference } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <ToggleGroup aria-label="Color scheme" className={cn("max-w-full", className)} disabled={!writable} size="sm" value={[preference]}
    onValueChange={([value]) => { if (value && writable) store.setPreference(parseThemePreference(value)); }}>
    {themeOptions.map((option) => <ToggleGroupItem key={option.value} value={option.value}>{option.label}</ToggleGroupItem>)}
  </ToggleGroup>;
}

export function ChoiceToggle({ id, writable, className }: { id: Exclude<AppearanceChoiceId, "palette">; writable: boolean; className?: string }) {
  const { value } = useChoice(id);
  const choice = appearanceChoices[id];
  return <ToggleGroup aria-label={choice.label} className={cn("h-auto max-w-full flex-wrap", className)} disabled={!writable} size="sm" value={[value]}
    onValueChange={([next]) => { if (next && writable && isAppearanceValue(id, next)) getChoiceStore(id).set(next); }}>
    {(choice.options as readonly ChoiceOption[]).map((option) => <ToggleGroupItem className="h-(--control-height) shrink-0" key={option.value} aria-description={option.description} value={option.value}>{option.label}</ToggleGroupItem>)}
  </ToggleGroup>;
}

export function PaletteChoices({ writable, scheme, labelledBy }: { writable: boolean; scheme: ResolvedTheme; labelledBy: string }) {
  const { value } = useChoice("palette");
  const store = getChoiceStore("palette");
  return <RadioGroup aria-labelledby={labelledBy} className="grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-1" disabled={!writable} value={value}
    onValueChange={(next) => { if (writable && isAppearanceValue("palette", next)) store.set(next); }}>
    {paletteOptions.map((option) => <PaletteChoice key={option.value} description={option.description} label={option.label} palette={option.value} scheme={scheme} />)}
  </RadioGroup>;
}

function PaletteChoice({ description, label, palette, scheme }: { description: string; label: string; palette: string; scheme: ResolvedTheme }) {
  return <Radio.Root value={palette} aria-label={label} aria-description={description}
    className={cn("flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border border-transparent p-1 text-left transition-colors hover:border-border-strong data-disabled:cursor-not-allowed data-disabled:opacity-60 selected:border-selected-border selected:ring-1 selected:ring-selected-border", focusRing)}>
    <span aria-hidden data-palette={palette} data-theme={scheme} className="flex h-12 overflow-hidden rounded-md border border-border bg-background text-foreground">
      <span className="w-4 flex-none border-r border-border-soft bg-shell" />
      <span className="flex min-w-0 flex-1 flex-col gap-1 p-2">
        <span className="h-1.5 w-2/5 rounded-full bg-foreground" />
        <span className="flex items-center gap-2">
          <span className="h-3 w-8 rounded-sm bg-primary" />
          <span className="h-3 w-10 rounded-sm border border-code-border bg-code" />
        </span>
      </span>
    </span>
    <span className="font-semibold text-foreground [overflow-wrap:anywhere]">{label}</span>
  </Radio.Root>;
}

const quickRows = [
  { id: "corners", hint: "Radius of controls and panels" },
  { id: "codeStyle", hint: "How code in a sentence is drawn" },
  { id: "density", hint: "Padding of table rows" },
] as const;

/** The appearance within reach from the header: the same controls as Settings, Appearance, without leaving the run. */
export function AppearanceQuickSwitch() {
  return <Popover>
    <PopoverTrigger render={<Button aria-label="Appearance" className="self-center" size="icon-lg" aria-description="Appearance" variant="ghost"><PaletteIcon /></Button>} />
    <PopoverContent align="end" aria-label="Appearance" heading="Appearance" className="w-[min(360px,var(--available-width))]">
      <QuickSwitchControls />
    </PopoverContent>
  </Popover>;
}

function QuickSwitchControls() {
  const access = useAccess();
  const store = getThemeStore();
  const { appearance } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const writable = access.can("settings.write");
  return <>
    <section className="flex flex-col gap-1">
      <h3 className="font-semibold" id="quick-palette-title">Palette</h3>
      <PaletteChoices labelledBy="quick-palette-title" scheme={appearance} writable={writable} />
    </section>
    <div className="entry-list">
      <SettingRow label="Color scheme"><SchemeToggle writable={writable} /></SettingRow>
      {quickRows.map((row) => <SettingRow key={row.id} label={<span aria-description={row.hint}>{appearanceChoices[row.id].label}</span>}>
        <ChoiceToggle id={row.id} writable={writable} />
      </SettingRow>)}
    </div>
    {!writable && <p className="text-muted-foreground">With your permissions, the appearance is read-only.</p>}
  </>;
}
