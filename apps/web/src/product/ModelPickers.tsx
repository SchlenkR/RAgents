import { BoxIcon, BrainIcon } from "lucide-react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "../ui";

export interface PickerOption {
  readonly value: string;
  readonly label: string;
}

const compactTrigger = "min-w-0 max-w-full border-transparent bg-transparent px-2 font-medium text-muted-foreground dark:bg-transparent";
export const modelFieldsClass = "grid w-full min-w-0 items-center gap-1 @[480px]/setting:justify-end @[480px]/setting:grid-cols-[minmax(0,220px)_120px] @[480px]/setting:gap-3";
const formTrigger = "w-full min-w-0 max-w-full";

/** The model and reasoning pickers of every place that chooses a model: ghost pickers in a composer, fields in a form. */
export function ModelPickers({ models, model, onModel, reasoning, reasoningValue, onReasoning, disabled = false, appearance = "form" }: {
  models: readonly PickerOption[];
  model: string;
  onModel: (model: string) => void;
  reasoning: readonly PickerOption[];
  reasoningValue: string | undefined;
  onReasoning: (level: string) => void;
  disabled?: boolean;
  appearance?: "composer" | "header" | "form";
}) {
  const compact = appearance !== "form";
  const trigger = compact ? compactTrigger : formTrigger;
  const size = compact ? "sm" : "default";
  const menu = compact ? "min-w-44" : undefined;
  const menuAlign = compact ? "end" : "start";
  // A composer sits at the bottom of its chat, so both menus open upwards there.
  const menuSide = appearance === "composer" ? "top" : "bottom";
  const pickerClass = appearance === "header"
    ? "flex min-w-0 items-center gap-1 @max-[480px]/header-dropdown:[&>button]:size-control-sm @max-[480px]/header-dropdown:[&>button]:justify-center @max-[480px]/header-dropdown:[&>button]:px-0 @max-[480px]/header-dropdown:[&>button>:first-child]:block @max-[480px]/header-dropdown:[&>button>:not(:first-child)]:hidden"
    : "flex min-w-0 flex-auto items-center gap-1 @max-[440px]/composer:flex-none @max-[440px]/composer:gap-0";
  return <div className={compact ? pickerClass : modelFieldsClass}>
    {!compact && <span aria-hidden className="text-muted-foreground @[480px]/setting:hidden">Model</span>}
    <Select disabled={disabled} items={models} value={model} onValueChange={(next) => { if (next !== null) onModel(next); }}>
      <SelectTrigger aria-label="Model" aria-description={compact ? models.find((entry) => entry.value === model)?.label : undefined}
        data-composer-picker={compact ? "model" : undefined} className={compact ? `${trigger} flex-auto shrink` : trigger} size={size}>
        {compact && <BoxIcon aria-hidden className="hidden" />}<SelectValue />
      </SelectTrigger>
      <SelectContent align={menuAlign} className={menu} side={menuSide}>
        {compact
          ? <SelectGroup><SelectLabel>Model</SelectLabel>{models.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup>
          : models.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
    {!compact && reasoning.length > 0 && <span aria-hidden className="mt-2 text-muted-foreground @[480px]/setting:hidden">Reasoning</span>}
    {reasoning.length > 0 && <Select disabled={disabled || reasoning.length < 2} items={reasoning} value={reasoningValue ?? ""} onValueChange={(next) => { if (next !== null) onReasoning(next); }}>
      <SelectTrigger aria-label="Reasoning" aria-description={compact ? reasoningValue : undefined}
        data-composer-picker={compact ? "reasoning" : undefined} className={trigger} size={size}>
        {compact && <BrainIcon aria-hidden className="hidden" />}<SelectValue />
      </SelectTrigger>
      <SelectContent align={menuAlign} className={menu} side={menuSide}>
        {compact
          ? <SelectGroup><SelectLabel>Reasoning</SelectLabel>{reasoning.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup>
          : reasoning.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>}
  </div>;
}
