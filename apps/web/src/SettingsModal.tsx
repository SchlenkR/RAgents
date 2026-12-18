import { useAccess } from "./AccessContext";
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, CircleAlertIcon, CopyIcon } from "lucide-react";
import { cn } from "cn";
import { Badge, Button, InteractiveItem, ChoiceSelect, Dialog, DialogContent, OverflowTabs, OverflowTabsList, Spinner, TabsContent } from "./ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@schlenkr/quassel";
import { SourceCode } from "./SourceCode";
import { formatBytes } from "./lib/format";
import { settingsPageClass, settingsPageTitleClass } from "./settings-page";
import { ThemeSettings } from "./ThemeSettings";
import { focusRing } from "./ui/interaction";
import { SettingRow } from "./ui/setting-row";
import { modelFieldsClass } from "./product/ModelPickers";
import { SearchInput } from "./ui/search-input";
import { TitleModelSettings } from "./TitleModelSettings";
import { modelDefaultsChangedEvent } from "./model-settings-events";
import {
  getSettings,
  getSettingsSkill,
  type SettingsAgentHook,
  type SettingsModel,
  type SettingsProfile,
  type SettingsResponse,
  type SettingsSkill,
  type SettingsSkillDetail,
  type SettingsSkillFile,
  type SettingsTool,
} from "./api";
import type { PluginRegistry } from "./PluginRegistry";
import {
  capabilityGroups,
  contributionFilters,
  countContributions,
  entryActionLabel,
  filterGroup,
  groupContributions,
  pluginOverview,
  settingsForCategory,
  skillAudienceLabel,
  toolAvailabilityLabel,
  toolKindLabel,
  toolScopeLabel,
  functionSurfaceLabel,
  type ContributionFilter,
  type ContributionKind,
  type PluginGroup,
} from "./settings-contributions";

type SettingsPageSelection =
  | { kind: "models" | "appearance" | "runtime" | "plugins" }
  | { kind: "plugin"; id: string }
  | { kind: "capability"; id: ContributionKind };

const settingsAreas = [
  { id: "models", label: "Models" },
  { id: "appearance", label: "Appearance" },
  { id: "plugins", label: "Plugins" },
  { id: "runtime", label: "Runtime" },
] as const;
const capabilities = contributionFilters.filter(
  (option): option is { id: ContributionKind; label: string } => option.id !== "all",
);

const sectionCopyClass = "text-muted-foreground";
const navigationItemClass = "flex min-h-7 w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1 text-left [overflow-wrap:anywhere] max-md:w-auto max-md:flex-none max-md:whitespace-nowrap";
const navigationItemActiveClass = "bg-selected font-semibold";
const navigationItemQuietClass = "text-muted-foreground";
const navigationCountClass = "flex-none text-muted-foreground tabular-nums";
const loadStateClass = "flex min-h-full items-center justify-center gap-1 p-2 text-muted-foreground";
const ownerLinkClass = `flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-md text-left font-semibold text-foreground [overflow-wrap:anywhere] hover:text-primary ${focusRing}`;
const ownerLinkNoteClass = "flex-none font-normal text-primary";
const entryClass = "grid min-w-0 gap-1";
const entryHeaderClass = "flex flex-wrap items-start justify-between gap-3";
const entryCopyClass = "grid min-w-0 flex-1 gap-0.5";
const entryTitleClass = "font-semibold text-foreground";
const entryNoteClass = "text-base text-muted-foreground";
const statusListClass = "flex flex-wrap items-center gap-3";
const summaryClass = `cursor-pointer text-foreground ${focusRing} focus-visible:ring-inset`;
const preClass = "m-0 max-h-[520px] overflow-auto font-mono whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]";
const valueClass = "grid min-w-0 grid-cols-[176px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 max-sm:grid-cols-[minmax(0,1fr)_auto]";
const compactListClass = "grid gap-1 max-sm:entry-list max-sm:gap-0";
const runtimeFactClass = "grid min-w-0 grid-cols-[176px_minmax(0,1fr)_30%] items-start gap-x-3 gap-y-1 max-sm:grid-cols-1";
const catalogRowClass = "grid w-full min-w-0 grid-cols-[32%_minmax(0,1fr)_3rem_1rem] items-center gap-x-3 gap-y-0.5 px-2 text-left tabular-nums [overflow-wrap:anywhere] max-sm:grid-cols-[minmax(0,1fr)_auto_1rem]";

interface SettingsModalProps {
  onClose: () => void;
  registry: PluginRegistry;
}

type LoadState =
  | { status: "loading"; settings?: SettingsResponse }
  | { status: "ready"; settings: SettingsResponse }
  | { status: "failed"; error: string; settings?: SettingsResponse };

export function SettingsModal({ onClose, registry }: SettingsModalProps) {
  const access = useAccess();
  const [selection, setSelection] = useState<SettingsPageSelection>({ kind: "models" });
  const catalogVisible = selection.kind === "plugins" || selection.kind === "plugin" || selection.kind === "capability";
  const activeArea = catalogVisible ? "plugins" : selection.kind;
  const showNavigation = selection.kind === "plugin" || selection.kind === "capability";
  const [axis, setAxis] = useState<"plugin" | "capability">("plugin");
  const [lastPlugin, setLastPlugin] = useState<string | null>(null);
  const [lastCapability, setLastCapability] = useState<ContributionKind>("tools");
  const contentRef = useRef<HTMLDivElement>(null);
  const navigationRef = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState<ContributionFilter>("all");
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [catalogRequested, setCatalogRequested] = useState(false);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (catalogVisible || selection.kind === "runtime") setCatalogRequested(true);
  }, [catalogVisible, selection.kind]);

  useEffect(() => {
    if (!catalogRequested) return;
    const controller = new AbortController();
    setState((current) => ({ status: "loading", settings: current.settings }));
    void getSettings(controller.signal)
      .then((settings) => { if (!controller.signal.aborted) setState({ status: "ready", settings }); })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setState((current) => ({ status: "failed", settings: current.settings, error: caught instanceof Error ? caught.message : String(caught) }));
      });
    return () => controller.abort();
  }, [catalogRequested, reload]);

  useEffect(() => {
    const changed = () => { if (catalogRequested) setReload((value) => value + 1); };
    window.addEventListener(modelDefaultsChangedEvent, changed);
    return () => window.removeEventListener(modelDefaultsChangedEvent, changed);
  }, [catalogRequested]);

  const settings = state.settings ?? null;
  const groups = useMemo(
    () => settings === null ? [] : groupContributions(settings, registry),
    [settings, registry],
  );
  const filtered = useMemo(
    () => groups.map((group) => filterGroup(group, filter, query)),
    [groups, filter, query],
  );
  const active = selection.kind === "plugin"
    ? filtered.find((group) => group.id === selection.id)
    : undefined;
  const modelSettings = settingsForCategory(registry.settings, "models", access.can);
  const appearanceSettings = settingsForCategory(registry.settings, "appearance", access.can);
  const capabilityResults = useMemo(
    () => capabilities.map((option) => ({ ...option, groups: capabilityGroups(groups, option.id, query) })),
    [groups, query],
  );
  const activeCapability = selection.kind === "capability"
    ? capabilityResults.find((option) => option.id === selection.id)
    : undefined;

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [selection]);

  useEffect(() => {
    const navigation = navigationRef.current;
    if (!navigation) return;
    const revealSelection = () => navigation.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    revealSelection();
    const observer = new ResizeObserver(revealSelection);
    observer.observe(navigation);
    return () => observer.disconnect();
  }, [axis, selection, state.status]);

  function openPlugin(id: string) {
    if (selection.kind === "plugins" && id.toLowerCase().includes(query.trim().toLowerCase())) setQuery("");
    setAxis("plugin");
    setLastPlugin(id);
    setSelection({ kind: "plugin", id });
  }

  function openArea(value: string) {
    const area = settingsAreas.find((entry) => entry.id === value);
    if (!area) throw new Error(`Unknown settings area: ${value}`);
    if (area.id === "plugins") changeAxis(axis);
    else setSelection({ kind: area.id });
  }

  function changeAxis(next: "plugin" | "capability") {
    setAxis(next);
    setSelection(next === "capability"
      ? { kind: "capability", id: lastCapability }
      : lastPlugin === null ? { kind: "plugins" } : { kind: "plugin", id: lastPlugin });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <OverflowTabs className="contents" onValueChange={openArea} value={activeArea}>
    <DialogContent className="min-h-0 min-w-0 h-[calc(100%-16px)] w-[calc(100%-16px)] max-w-none"
      initialFocus={closeRef} closeRef={closeRef} scope="page" size="full" heading="Settings"
      headerActions={<OverflowTabsList aria-label="Settings areas" listClassName="h-8"
        items={settingsAreas.map((area) => ({ value: area.id, label: area.label }))} />}>
      {catalogVisible && <div className="flex flex-none flex-wrap items-center gap-1">
        {selection.kind === "plugin" && <Button aria-label="Back to installed plugins" size="icon-sm" variant="ghost"
          onClick={() => { setLastPlugin(null); setFilter("all"); setSelection({ kind: "plugins" }); }}><ArrowLeftIcon /></Button>}
        <ChoiceSelect label="Group plugins" size="sm" value={axis} onValueChange={changeAxis}
          options={[{ value: "plugin", label: "By plugin" }, { value: "capability", label: "By capability" }]} />
        {selection.kind === "plugin" && <ChoiceSelect label="Contribution kinds" size="sm" value={filter}
          onValueChange={setFilter} options={contributionFilters.map((option) => ({ value: option.id, label: option.label }))} />}
        <SearchInput className="flex-[1_1_180px]" icon aria-label="Search contributions" onValueChange={setQuery}
          placeholder="Search contributions" size="sm" value={query} />
      </div>}
      <TabsContent className={cn("grid min-h-0 min-w-0 flex-1", showNavigation
        ? "grid-cols-[204px_minmax(0,1fr)] gap-4 max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[auto_minmax(0,1fr)] max-md:gap-3"
        : "grid-cols-[minmax(0,1fr)]")} value={activeArea}>
        {showNavigation && <nav aria-label="Browse plugins" className="flex min-w-0 flex-col gap-1 overflow-y-auto max-md:flex-row max-md:overflow-x-auto" ref={navigationRef}>
          {axis === "plugin" && filtered.map((group) => {
            const count = countContributions(group);
            const selected = selection.kind === "plugin" && selection.id === group.id;
            const classNames = cn(navigationItemClass, selected ? navigationItemActiveClass : navigationItemQuietClass, count === 0 && "opacity-42");
            return (
              <InteractiveItem
                aria-current={selected ? "page" : undefined}
                className={classNames}
                key={group.id}
                onClick={() => openPlugin(group.id)}
                type="button"
              >
                {group.id}
                <span className={navigationCountClass}>{count}</span>
              </InteractiveItem>
            );
          })}
          {axis === "capability" && capabilityResults.map((option) => {
            const selected = selection.kind === "capability" && selection.id === option.id;
            const count = option.groups.reduce((sum, group) => sum + countContributions(group), 0);
            return (
              <InteractiveItem
                aria-current={selected ? "page" : undefined}
                className={cn(navigationItemClass, selected ? navigationItemActiveClass : navigationItemQuietClass)}
                key={option.id}
                onClick={() => {
                  setLastCapability(option.id);
                  setSelection({ kind: "capability", id: option.id });
                }}
                type="button"
              >
                {option.label}
                <span className={navigationCountClass}>{count}</span>
              </InteractiveItem>
            );
          })}
        </nav>}
        <div className="min-h-0 min-w-0 overflow-y-auto [scrollbar-width:thin]" ref={contentRef}>
          {selection.kind === "models" && <div className="@container/models">
            {modelSettings.length > 0 && <div aria-hidden className="text-muted-foreground @max-[480px]/models:hidden">
              <SettingRow label="Task"><div className={modelFieldsClass}><span>Model</span><span>Reasoning</span></div></SettingRow>
            </div>}
            <div className="entry-list">
              <PluginSettings contributions={modelSettings} />
              {access.can("settings.read") && <TitleModelSettings />}
            </div>
            {modelSettings.length === 0 && !access.can("settings.read") && <SettingsEmpty>No model settings are available for your access rights.</SettingsEmpty>}
          </div>}
          {selection.kind === "appearance" && <div className={settingsPageClass}>
            <ThemeSettings />
            <PluginSettings contributions={appearanceSettings} />
          </div>}
          {(catalogVisible || selection.kind === "runtime") && settings !== null && state.status !== "ready" && <p className="mb-3 text-muted-foreground" role={state.status === "failed" ? "alert" : "status"}>
            {state.status === "loading" ? "Refreshing catalog ..." : <>Could not refresh the catalog: {state.error} <Button onClick={() => setReload((value) => value + 1)} size="sm" variant="outline">Reload</Button></>}
          </p>}
          {(catalogVisible || selection.kind === "runtime") && settings === null && state.status === "loading" && (
            <div className={loadStateClass}>
              <Spinner aria-hidden className="size-3" />
              Loading runtime and plugins.
            </div>
          )}
          {(catalogVisible || selection.kind === "runtime") && settings === null && state.status === "failed" && (
            <div className={cn(loadStateClass, "flex-col text-center text-destructive")} role="alert">
              <CircleAlertIcon size={14} />
              <strong className="text-base text-foreground">Catalog unreachable</strong>
              <span className="max-w-[560px]">{state.error}</span>
              <Button className="mt-2" onClick={() => setReload((value) => value + 1)} size="sm" variant="outline">Reload</Button>
            </div>
          )}
          {settings !== null && selection.kind === "runtime" && <RuntimePage groups={groups} settings={settings} />}
          {settings !== null && selection.kind === "plugins" && <PluginOverview groups={groups} onOpenPlugin={openPlugin} query={query} />}
          {settings !== null && selection.kind === "plugin" && (
            active === undefined
              ? <div className={settingsPageClass}><SettingsEmpty>This plugin is no longer loaded.</SettingsEmpty></div>
              : <PluginPage group={active} key={active.id} settings={registry.settings} />
          )}
          {settings !== null && activeCapability !== undefined && (
            <div className={settingsPageClass}>
              {activeCapability.groups.length === 0 && <SettingsEmpty>No contributions found. Choose another capability or change the search.</SettingsEmpty>}
              {activeCapability.groups.map((group) => (
                <PluginPage
                  group={group} key={`${activeCapability.id}:${group.id}`} settings={group.settings}
                  onOpenPlugin={() => { setFilter("all"); setQuery(""); openPlugin(group.id); }}
                />
              ))}
            </div>
          )}
        </div>
      </TabsContent>
    </DialogContent>
    </OverflowTabs>
    </Dialog>
  );
}

function PluginOverview({ groups, onOpenPlugin, query }: {
  groups: readonly PluginGroup[];
  onOpenPlugin: (id: string) => void;
  query: string;
}) {
  const entries = pluginOverview(groups, query);
  return <div className="grid gap-1">
    <div aria-hidden className={cn(catalogRowClass, "text-muted-foreground")}>
      <span>Plugin</span>
      <span className="max-sm:hidden">Contributions</span>
      <span className="text-right">Total</span>
    </div>
    <ul aria-label="Installed plugins" className={compactListClass}>
      {entries.map(({ id, labels, total }) => <li className="min-w-0" key={id}>
        <InteractiveItem className={cn(catalogRowClass, "min-h-7")} onClick={() => onOpenPlugin(id)}>
          <span className="font-semibold">{id}</span>
          <span className="text-muted-foreground max-sm:col-span-full max-sm:row-start-2">{labels.join(", ") || "None"}</span>
          <span className="text-right">{total}</span>
          <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
        </InteractiveItem>
      </li>)}
    </ul>
    {!entries.length && <SettingsEmpty>No plugins found.</SettingsEmpty>}
  </div>;
}

function RuntimePage({ groups, settings }: { groups: readonly PluginGroup[]; settings: SettingsResponse }) {
  const { runtime, product, profiles, models, systemPrompt } = settings;
  const internalHooks = settings.agentHooks.filter((hook) => hook.kind === "internal");
  const limits = new Set(profiles.map(profileLimits));
  return (
    <div className={settingsPageClass}>
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <strong>{product.title}</strong>
          <span className="text-muted-foreground">{product.id}</span>
          <span>/</span>
          <span>{runtime.profile}</span>
          <span className="ml-auto">{runtime.host.mode === "native" ? "Local" : "Container"} / {runtime.host.platform}</span>
          <span className="text-muted-foreground">{runtime.workspaceMode} per run</span>
        </div>
        <p className="text-muted-foreground">{counted(models.length, "model")} / {counted(profiles.length, "profile")} / {counted(groups.length, "plugin")} / {counted(settings.tools.length, "function")}</p>
      </header>
      <div className={compactListClass}>
        <SettingsValue label="Working directory" value={runtime.host.workingDirectory} copy />
        <SettingsValue label="Data directory" value={runtime.dataDirectory} copy />
        <SettingsValue label="Configuration file" value={runtime.configFile ?? "none loaded"} copy={runtime.configFile !== null} />
        <SettingsValue label="Workspace pattern per run" value={runtime.workspace.directoryPattern} copy />
        <SettingsValue label="File storage per run" value={runtime.documents?.directoryPattern ?? "no document store loaded"} copy={runtime.documents !== null} />
      </div>
      <SettingsSection title="Available models">
        <div className={compactListClass}>
          {models.map((model) => <div key={modelKey(model)} className={runtimeFactClass}>
            <span>{model.label}</span>
            <code>{model.provider} / {model.model}</code>
            <span className="text-muted-foreground">{model.driver}</span>
          </div>)}
        </div>
      </SettingsSection>
      <SettingsSection title="Profiles">
        <div className={limits.size > 1 ? "entry-list" : compactListClass}>
          {profiles.map((profile) => <div key={profile.name} className={runtimeFactClass}>
            <span>{profile.name}</span>
            <span>{profile.description}</span>
            <span className="text-muted-foreground">{profile.driver === "agent"
              ? [profile.driver, profile.provider, profile.model, profile.thinking].filter(Boolean).join(" / ")
              : profile.driver}</span>
            {limits.size > 1 && <span className="col-span-full text-muted-foreground">{profileLimits(profile)}</span>}
          </div>)}
        </div>
        {limits.size === 1 && <p className="text-muted-foreground">{[...limits][0]}</p>}
      </SettingsSection>
      <SettingsSection title="System prompt and runtime contracts">
        <div className={compactListClass}>
          <SettingsValue label={systemPrompt.composition} value={systemPrompt.content} copyLabel="Copy product system prompt" />
          {systemPrompt.runtimeContracts.map((contract) => (
            <SettingsValue key={contract.audience} collapsible label={contract.audience === "chat" ? "Chat agent" : "Agent"}
              value={contract.content} copyLabel={`Copy ${contract.audience} runtime contract`} />
          ))}
        </div>
        <p className={sectionCopyClass}>The final prompt depends on the run.</p>
      </SettingsSection>
      <SettingsSection title="Internal hooks">
        {internalHooks.length === 0
          ? <SettingsEmpty>No internal hook registered.</SettingsEmpty>
          : <div className="entry-list">{internalHooks.map((hook) => <HookEntry hook={hook} key={hook.id} />)}</div>}
      </SettingsSection>
    </div>
  );
}

function profileLimits(profile: SettingsProfile) {
  const workspace = profile.isolateWorkspace ? "Own agent workspace" : "Shared run workspace";
  const timeout = !profile.turnTimeoutMs ? "No turn inactivity limit" : `Turn inactivity limit ${formatDuration(profile.turnTimeoutMs)}`;
  return `${workspace} / ${timeout}`;
}

function PluginSettings({ contributions }: { contributions: PluginRegistry["settings"] }) {
  const access = useAccess();
  return contributions.filter((item) => !item.readRight || access.can(item.readRight)).map(({ id, label, rowDescription, Settings }) =>
    rowDescription === undefined
      ? <SettingsSection key={id} title={label}><Settings /></SettingsSection>
      : <SettingRow key={id} label={label} description={rowDescription}><Settings /></SettingRow>);
}

function PluginPage({ group, settings, onOpenPlugin }: {
  group: PluginGroup;
  settings: PluginRegistry["settings"];
  onOpenPlugin?: () => void;
}) {
  const [selectedSkill, setSelectedSkill] = useState<SettingsSkill | null>(null);
  if (selectedSkill) return <SkillDetail onBack={() => setSelectedSkill(null)} skill={selectedSkill} />;
  const publicConfig = group.clientConfig === undefined ? undefined : sanitizedValue(group.clientConfig);
  const publicConfigText = publicConfig === undefined ? undefined : JSON.stringify(publicConfig, null, 2) ?? "{}";
  const contributions = settings.filter((contribution) => contribution.owner === group.id);
  const empty = contributions.length === 0 && countContributions(group) === 0 && group.web.state === "hidden";
  return (
    <div className={settingsPageClass}>
      {onOpenPlugin
        ? <button className={ownerLinkClass} onClick={onOpenPlugin} type="button">
            <span>{group.id} <span className={navigationCountClass}>{countContributions(group)}</span></span>
            <span className={ownerLinkNoteClass}>Open plugin</span>
          </button>
        : <header className={cn(statusListClass, "text-muted-foreground")}>
            <h2 className="sr-only">{group.id}</h2>
            <StatusBadge active={group.serverRegistered} label={group.serverRegistered ? "Server registered" : "Server unknown"} />
            <StatusBadge active={group.webActive} label={group.webActive ? "Web active" : "Web inactive"} />
            <span className="ml-auto">{group.requires.length === 0 ? "No dependencies" : `Dependencies: ${group.requires.join(", ")}`}</span>
          </header>}
      <PluginSettings contributions={contributions} />
      {group.tools.length > 0 && (onOpenPlugin
        ? <Functions tools={group.tools} />
        : <SettingsSection count={group.tools.length} title="Functions"><Functions tools={group.tools} /></SettingsSection>)}
      {group.prompts.length > 0 && (
        <SettingsSection count={group.prompts.length} title="Prompts">
          <div className="entry-list">
            {group.prompts.map((contribution) => (
              <details className="min-w-0" key={contribution.id}>
                <summary className={summaryClass}>
                  <span className={entryCopyClass}>
                    <strong className={entryTitleClass}>{contribution.id}</strong>
                    <small className={entryNoteClass}>{contribution.owner}</small>
                  </span>
                  <Badge tone="neutral">Order {contribution.order}</Badge>
                </summary>
                <PromptCode content={contribution.content} copyLabel={`Copy ${contribution.id}`} />
              </details>
            ))}
          </div>
        </SettingsSection>
      )}
      {group.startEntries.length > 0 && (
        <SettingsSection count={group.startEntries.length} title="Templates">
          <p className={sectionCopyClass}>
            What the plugin puts on the Start page. A skill opens an editable task;
            a run script builds the run itself before
            the chat begins. If a template names a guide, the click opens its dialog first.
          </p>
          <div className="entry-list">
            {group.startEntries.map((entry) => (
              <article className={entryClass} key={entry.id}>
                <header className={entryHeaderClass}>
                  <span className={entryCopyClass}>
                    <strong className={entryTitleClass}>{entry.title}</strong>
                    <small className={entryNoteClass}>{entry.owner} / {entry.id}</small>
                  </span>
                  <Badge tone="neutral">{entryActionLabel(entry)}</Badge>
                  {entry.action === "skill" && <CopyButton label={`Copy ${entry.title}`} text={entry.prompt} />}
                </header>
                <p className={sectionCopyClass}>{entry.description}</p>
                {entry.action === "skill" && <p className={sectionCopyClass}>Category: {entry.category}</p>}
                {entry.action === "skill" && <pre className={cn(preClass, "max-h-[180px]")}>{entry.prompt}</pre>}
                {entry.action === "skill" && (
                  <p className={sectionCopyClass}>
                    Skill <code>{entry.skill}</code>
                    {entry.guide ? <> · guide <code>{entry.guide}</code></> : " · no guide"}
                  </p>
                )}
                {entry.action === "script" && (
                  <p className={sectionCopyClass}>
                    {entry.agent === false ? "The script chooses the primary actor" : `Chat agent: ${entry.agent ?? "profile default"}`}
                    {entry.guide ? <> · guide <code>{entry.guide}</code></> : " · no guide"}
                  </p>
                )}
              </article>
            ))}
          </div>
        </SettingsSection>
      )}
      {group.skills.length > 0 && (
        <SettingsSection count={group.skills.length} title="Skills">
          <div className="entry-list">
            {group.skills.map((skill) => (
              <button
                className={cn(entryClass, "group relative w-full cursor-pointer pr-[34px] text-left hover:bg-hover", focusRing)}
                key={skill.id}
                onClick={() => setSelectedSkill(skill)}
                type="button"
              >
                <header className={entryCopyClass}>
                  <strong className={entryTitleClass}>{skill.id}</strong>
                  <small className={entryNoteClass}>{skill.owner}</small>
                </header>
                <span className={statusListClass}>
                  {skill.audiences.map((audience) => (
                    <StatusBadge active key={audience} label={skillAudienceLabel(audience)} />
                  ))}
                </span>
                <span className="grid min-w-0 gap-1">
                  {skill.paths.map((path) => <code className="whitespace-normal wrap-anywhere font-mono text-base text-muted-foreground" key={path} aria-label={path}>{path}</code>)}
                </span>
                <span aria-hidden className="absolute top-1/2 right-3 flex -translate-y-1/2 text-muted-foreground group-hover:text-primary group-focus-visible:text-primary"><ChevronRightIcon size={13} /></span>
              </button>
            ))}
          </div>
        </SettingsSection>
      )}
      {group.hooks.length > 0 && (
        <SettingsSection count={group.hooks.length} title="Hooks">
          <div className="entry-list">
            {group.hooks.map((hook) => (
              <HookEntry hook={hook} key={hook.id} />
            ))}
          </div>
        </SettingsSection>
      )}
      {(group.configuration.length > 0 || publicConfigText !== undefined) && (
        <SettingsSection count={group.configuration.length} title="Configuration">
          <p className={sectionCopyClass}>
            Shown are the origin of the configuration keys and the public client configuration,
            never secret values.
          </p>
          {group.configuration.length > 0 && (
            <div className={entryClass}>
              <span className="text-muted-foreground">Configuration sources</span>
              <div className="flex flex-wrap gap-1">
                {group.configuration.map((entry) => (
                  <Badge className="max-w-full gap-2" key={entry.key} tone="neutral">
                    <code className="min-w-0 whitespace-normal wrap-anywhere font-mono text-foreground" aria-label={entry.key}>{entry.key}</code>
                    <small className="text-base">{entry.secret ? `${entry.source} (secret)` : entry.source}</small>
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {publicConfigText !== undefined && (
            <PromptCode content={publicConfigText} copyLabel={`Copy ${group.id} client configuration`} />
          )}
        </SettingsSection>
      )}
      {group.web.state !== "hidden" && (
        <SettingsSection
          count={group.web.state === "contributions" ? group.web.contributions.length : undefined}
          title="Web"
        >
          {group.web.state === "none" && <SettingsEmpty>No web module</SettingsEmpty>}
          {group.web.state === "withoutContributions" && <SettingsEmpty>Web module without contributions</SettingsEmpty>}
          {group.web.state === "contributions" && (
            <div className={compactListClass}>
              {group.web.contributions.map((contribution) => (
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1" key={contribution.kind}>
                  <span>{contribution.kind}</span>
                  <span className="text-muted-foreground">{contribution.details.join(", ")}</span>
                  <span className="ml-auto tabular-nums">{contribution.count}</span>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>
      )}
      {empty && <SettingsEmpty>No contributions match the filter and search.</SettingsEmpty>}
    </div>
  );
}

type SkillLoadState =
  | { status: "loading" }
  | { status: "ready"; detail: SettingsSkillDetail }
  | { status: "failed"; error: string };

function SkillDetail({ onBack, skill }: { onBack: () => void; skill: SettingsSkill }) {
  const [state, setState] = useState<SkillLoadState>({ status: "loading" });
  const [activeFile, setActiveFile] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    setActiveFile(null);
    void getSettingsSkill(skill.id, controller.signal)
      .then((detail) => setState({ status: "ready", detail }))
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "failed", error: caught instanceof Error ? caught.message : String(caught) });
      });
    return () => controller.abort();
  }, [skill.id]);

  const files = state.status === "ready" ? state.detail.files : [];
  const active = files.find((file) => skillFileKey(file) === activeFile) ?? files[0];

  return (
    <div className={settingsPageClass}>
      <header className="flex items-center gap-3">
        <Button aria-label="Back to contributions" onClick={onBack} size="icon-sm" variant="ghost"><ArrowLeftIcon /></Button>
        <span className="grid gap-1">
          <h2 className={settingsPageTitleClass}>{skill.id}</h2>
          <p className="text-base text-muted-foreground">{skill.owner}{files.length > 0 && ` / ${files.length} ${files.length === 1 ? "file" : "files"}`}</p>
        </span>
      </header>
      <SettingsSection title="Availability">
        <SettingsValue label="Audience" value={skill.audiences.map(skillAudienceLabel).join(", ")} />
        <SettingsValue label="Agents" value={skill.agents?.join(", ") ?? "Every agent"} />
      </SettingsSection>
      <SettingsSection title="Registered paths">
        {skill.paths.map((path) => <SettingsValue copy key={path} label="Path" value={path} />)}
      </SettingsSection>
      {state.status === "loading" && (
        <div className={loadStateClass}>
          <Spinner aria-hidden className="size-3" />
          Reading skill.
        </div>
      )}
      {state.status === "failed" && (
        <div className={cn(loadStateClass, "flex-col text-center text-destructive")} role="alert">
          <CircleAlertIcon size={14} />
          <strong className="text-base text-foreground">Skill not readable</strong>
          <span className="max-w-[560px]">{state.error}</span>
        </div>
      )}
      {state.status === "ready" && files.length === 0 && (
        <SettingsEmpty>The skill path contains no files.</SettingsEmpty>
      )}
      {files.length > 1 && (
        <ChoiceSelect label="Skill file" size="sm" value={active ? skillFileKey(active) : ""} onValueChange={setActiveFile} options={files.map((file) => ({ value: skillFileKey(file), label: file.path }))} />
      )}
      {active && <SkillDocument file={active} />}
    </div>
  );
}

function SkillDocument({ file }: { file: SettingsSkillFile }) {
  return (
    <article className="min-w-0">
      <header className="flex items-center justify-between gap-3">
        <span className={entryCopyClass}>
          <strong className={entryTitleClass}>{file.path}</strong>
          <small className="text-base text-muted-foreground">{formatBytes(file.bytes)}</small>
        </span>
        {file.content !== null && <CopyButton label={`Copy ${file.path}`} text={skillFileText(file)} />}
      </header>
      {file.frontMatter !== null && (
        <details className="mt-3 min-w-0">
          <summary className={summaryClass}>
            <span className={entryCopyClass}>
              <strong className={entryTitleClass}>Frontmatter</strong>
              <small className={entryNoteClass}>Header data the agent runtime reads from the file</small>
            </span>
          </summary>
          <PromptCode content={file.frontMatter} copyLabel="Copy frontmatter" />
        </details>
      )}
      {file.content === null
        ? <SettingsEmpty className="m-3">This file cannot be shown as text.</SettingsEmpty>
        : file.path.toLowerCase().endsWith(".md")
          ? <div className="pt-3"><Markdown text={file.content} /></div>
          : <div className="overflow-auto"><SourceCode className="pt-3" content={file.content} path={file.path} /></div>}
    </article>
  );
}

function HookEntry({ hook }: { hook: SettingsAgentHook }) {
  return (
    <article className={entryClass}>
      <header className={entryHeaderClass}>
        <span className={entryCopyClass}>
          <strong className={entryTitleClass}>{hook.id}</strong>
          <small className={entryNoteClass}>{hook.owner}</small>
        </span>
        <StatusBadge active label={hook.kind === "internal" ? "Internal" : "Plugin contribution"} />
      </header>
      <SettingsValue label="Resolved per agent" value={hook.resolvesPerAgent ? "Yes" : "No"} />
      {hook.factories.length > 0 && (
        <SettingsValue
          label="Factories"
          value={hook.factories
            .map((factory) => `${factory.name} (${factory.scope})`)
            .join(", ")}
        />
      )}
    </article>
  );
}

function toolDetails(tool: SettingsTool) {
  return [
    toolKindLabel(tool.kind),
    tool.source,
    toolScopeLabel(tool.scope),
    functionSurfaceLabel(tool.nativeTool),
    toolAvailabilityLabel(tool.availability),
    tool.availabilityDetail,
  ].join(" / ");
}

function Functions({ tools }: { tools: readonly SettingsTool[] }) {
  const details = new Set(tools.map(toolDetails));
  return <div>
    <div className="entry-list">
      {tools.map((tool) => <article key={tool.id} className="grid gap-0.5">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <code className="font-semibold">{tool.name}</code>
          <span className="text-muted-foreground">{tool.id}</span>
        </header>
        <p>{tool.description}</p>
        {details.size > 1 && <p className="text-muted-foreground">{toolDetails(tool)}</p>}
      </article>)}
    </div>
    {details.size === 1 && <p className="text-muted-foreground">{[...details][0]}</p>}
  </div>;
}

function SettingsSection({ children, count, title }: { children: ReactNode; count?: number; title: string }) {
  return <section className="grid min-w-0 gap-1">
    <header className="flex items-center gap-1">
      <h3 className="font-semibold text-foreground">{title}</h3>
      {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
    </header>
    {children}
  </section>;
}

function SettingsValue({ copy, copyLabel, label, value, collapsible }: {
  copy?: boolean;
  copyLabel?: string;
  label: string;
  value: string;
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <div className={valueClass}>
      {collapsible
        ? <button className={cn("flex items-center gap-1 text-left text-muted-foreground max-sm:col-span-full", focusRing)}
            type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <ChevronRightIcon aria-hidden className={cn("size-3.5", expanded && "rotate-90")} />{label}
          </button>
        : <span className="text-muted-foreground max-sm:col-span-full">{label}</span>}
      {expanded && <code className={preClass} aria-label={value}>{value}</code>}
      {expanded && (copy || copyLabel) && <CopyButton label={copyLabel ?? `Copy ${label}`} text={value} />}
    </div>
  );
}

function PromptCode({ content, copyLabel }: { content: string; copyLabel: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <pre className={preClass}>{content}</pre>
      <CopyButton label={copyLabel} text={content} />
    </div>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);
  const copy = () => {
    if (!navigator.clipboard) {
      setStatus("failed");
      return;
    }
    void navigator.clipboard.writeText(text)
      .then(() => setStatus("copied"))
      .catch(() => setStatus("failed"));
  };
  const statusLabel = status === "copied" ? "Copied" : status === "failed" ? "Not copied" : "Copy";
  return (
    <Button
      aria-label={label}
      className="flex-none"
      onClick={copy}
      size="icon-xs"
      aria-description={statusLabel}
      variant="ghost"
    >
      {status === "copied" ? <CheckIcon /> : status === "failed" ? <CircleAlertIcon /> : <CopyIcon />}
    </Button>
  );
}

function StatusBadge({ active, label }: { active: boolean; label: string }) {
  return <span className="inline-flex items-center gap-1">
    {active && <CheckIcon aria-hidden className="size-3.5 text-success" />}{label}
  </span>;
}

function SettingsEmpty({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-muted-foreground", className)}>{children}</p>;
}

const modelKey = (model: SettingsModel) => `${model.driver}/${model.provider ?? ""}/${model.model ?? ""}`;

const skillFileKey = (file: SettingsSkillFile) => `${file.root}/${file.path}`;

const counted = (count: number, noun: string) => `${count} ${count === 1 ? noun : `${noun}s`}`;

const skillFileText = (file: SettingsSkillFile) =>
  file.frontMatter === null ? file.content ?? "" : `---\n${file.frontMatter}\n---\n\n${file.content ?? ""}`;

const formatDuration = (milliseconds: number) => {
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${seconds.toLocaleString()} s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${minutes.toLocaleString()} min`;
  return `${(minutes / 60).toLocaleString()} h`;
};

const sensitiveKey = (key: string) => /secret|token|password|credential|api.?key|authorization|cookie/i.test(key);

const sanitizedValue = (value: unknown, key = ""): unknown => {
  if (key && sensitiveKey(key)) return "[hidden]";
  if (Array.isArray(value)) return value.map((entry) => sanitizedValue(entry));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([entryKey, entryValue]) => [entryKey, sanitizedValue(entryValue, entryKey)]),
  );
};
