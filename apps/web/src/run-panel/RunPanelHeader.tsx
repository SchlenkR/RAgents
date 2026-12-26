import { useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { BellIcon, ChevronDownIcon, EyeIcon, UnplugIcon, UsersIcon } from "lucide-react";
import type { AttentionState, PluginRegistry, SessionContext, SessionNavigation } from "../PluginRegistry";
import { sharedWithYouLabel } from "../run-sharing";
import { StartOptionBadges } from "../StartOptions";
import { DetailRow, HeaderDropdown, InteractiveItem } from "../ui";
import { HeaderLabel, ProcessingDot } from "@ragents/ui/ui/header-label.tsx";
import { RunScriptMenu } from "./RunScriptMenu";
import { RunShareButton } from "./RunShareButton";
import { HeaderControls, useRunHeader } from "./RunHeader";

const titleClass = "flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-1 self-center rounded-md px-1 text-left text-base";
const statusBadgeClass = "inline-flex flex-none items-center gap-1 px-1 font-normal";

/** The run title with its status, and the run's controls for the panel header; bar actions stay direct and run details sit behind the title. */
export function RunPanelHeader({ actionsRef, attention, contributions, navigation, registry, runError, session, working }: {
  actionsRef?: Ref<HTMLDivElement>;
  attention: AttentionState | undefined;
  contributions: PluginRegistry["sessionHeaders"];
  navigation: SessionNavigation;
  registry: PluginRegistry;
  runError: string | undefined;
  session: SessionContext;
  working: boolean;
}) {
  const header = useRunHeader();
  const [open, setOpen] = useState(false);
  const title = session.session.title || "New run";
  const sharedAccess = session.session.sharedAccess;
  const description = ["Show run details", working && "Processing", runError && "Run unreachable", attention?.label,
    sharedAccess && sharedWithYouLabel(sharedAccess)].filter(Boolean).join(". ");
  const details = [
    ...registry.sessionMetadata.map(({ id, order, Metadata }) => ({ id, order, content: <Metadata session={session.session} /> })),
    ...contributions.filter((entry) => (entry.placement ?? "details") === "details").map(({ id, order, label, explanation, Header }) => ({
      id, order, content: label
        ? <DetailRow explanation={explanation} label={label}><Header navigation={navigation} session={session} /></DetailRow>
        : <Header navigation={navigation} session={session} />,
    })),
  ].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const actions = contributions.filter((entry) => entry.placement === "actions");
  const controls = <>
    {contributions.filter((entry) => entry.placement === "bar").map(({ id, Header }) => <Header key={id} navigation={navigation} session={session} />)}
    {session.session.canShare && <RunShareButton runId={session.session.id} shared={session.session.shared === true} title={title} />}
    <RunScriptMenu runId={session.session.id} />
  </>;
  const windows = <div className="min-w-0 max-w-full empty:hidden" ref={actionsRef} />;
  return <div className={header ? "flex min-w-0 max-w-full items-center" : "flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1"}>
    <HeaderDropdown label="Run details" onOpenChange={setOpen} open={open} trigger={<InteractiveItem aria-description={description} aria-label={title} className={titleClass} type="button">
      <strong className="min-w-0 truncate text-base font-semibold" data-header-title>{title}</strong>
      {working && <ProcessingDot label="Processing" />}
      {runError && <span className={`${statusBadgeClass} text-destructive`}><UnplugIcon aria-hidden /><HeaderLabel collapse="status">Run unreachable</HeaderLabel></span>}
      {attention && <span className={`${statusBadgeClass} text-warning`} role="status"><BellIcon aria-hidden /><HeaderLabel collapse="status">{attention.label}</HeaderLabel></span>}
      {sharedAccess && <span aria-label={sharedWithYouLabel(sharedAccess)} className={`${statusBadgeClass} text-muted-foreground`}>
        {sharedAccess === "read" ? <EyeIcon aria-hidden /> : <UsersIcon aria-hidden />}<HeaderLabel collapse="status">{sharedAccess === "read" ? "View only" : "Shared"}</HeaderLabel>
      </span>}
      <ChevronDownIcon aria-hidden className="size-4 flex-none text-muted-foreground" />
    </InteractiveItem>}>
      <div className="min-w-0" data-slot="run-details-sheet">
        <div className="flex flex-wrap items-baseline justify-between gap-1 pb-1">
          <strong className="min-w-0">{title}</strong>
          {attention && <span className="text-warning">{attention.label}</span>}
        </div>
        {details.map(({ id, content }) => <div className="min-w-0 empty:hidden" key={id}>{content}</div>)}
        {runError && <DetailRow label="Connection"><span className="text-destructive" role="alert">{runError}</span></DetailRow>}
        {sharedAccess && <DetailRow label="Access">{sharedWithYouLabel(sharedAccess)}</DetailRow>}
        <StartOptionBadges covered={new Set(registry.sessionMetadata.map(({ id }) => id))} registry={registry} session={session} />
      </div>
      {actions.length > 0 && <footer className="flex min-w-0 flex-wrap items-center gap-3 border-t border-border pt-3 empty:hidden" data-slot="run-details-footer">
        {actions.map(({ id, Header }) => <Header key={id} navigation={navigation} session={session} />)}
      </footer>}
    </HeaderDropdown>
    {header ? <>
      {header.windows && createPortal(windows, header.windows)}
      <HeaderControls>{controls}</HeaderControls>
    </> : <>{windows}{controls}</>}
  </div>;
}
