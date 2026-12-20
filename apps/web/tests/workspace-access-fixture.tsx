import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerToolbar } from "../src/chat/ComposerNotice";
import { AddresseeControl } from "../../../plugins/ragents.orchestration/web/run-panel/AddresseeControl";
import { AccessBadge, AccessControl } from "../../../plugins/ragents.workspace/web/AccessOption";
import { WORKSPACE_ACCESS_OPTION_ID, isWorkspaceAccessLevel, type WorkspaceAccessLevel } from "../../../plugins/ragents.workspace/contract";
import type { SessionContext, StartOptionState } from "../src/PluginRegistry";
import { ChatViewSwitches, useChatViewSettings } from "../src/chat-view-settings";
import { ContextUsageControl } from "../src/chat/ChatContextUsage";
import { QuasselHost } from "@ragents/ui/chat/QuasselHost.tsx";
import { ModelControl } from "../src/product/ModelControl";
import type { RunActor, RunView } from "../src/run-view";
import { initializeTheme } from "../src/theme";
import { initializeAppearance } from "../src/appearance";
import "../src/ui/tailwind.css";

const query = new URLSearchParams(location.search);
const changes: unknown[] = [];
const machine = query.has("workstation") ? "workstation" : "server";
const reason = query.has("forced") ? "The server requires strict access (PROCESS_SANDBOX=on)."
  : query.has("disabled") ? "Auto and full access on the server require administrator permissions." : null;
const session = {} as SessionContext;
const primary: RunActor = { id: "agent", handle: "coordinator-with-a-long-name", displayName: "Coordinator", kind: "agent", createdAt: "now", grants: [] };
const view: RunView = {
  id: "run", revision: 1, title: "Run", ownerId: "owner", primaryActorId: primary.id, createdAt: "now", forkedFrom: null,
  actors: [primary, { ...primary, id: "worker", handle: "worker", lifecycle: { kind: "running", startedAt: "now", turnId: "turn", inputId: "input" } }],
  inputs: [], turns: [], subscriptions: [], pluginStates: [], actions: [], artifacts: [],
};
const model = "a-long-model-name-that-cannot-fit-in-a-narrow-panel";
const modelOption: StartOptionState = {
  id: "ragents.model", owner: "ragents.product", value: { model, thinking: "high" }, selectable: true, locked: false, chosen: true,
  presentation: { kind: "model", provider: "provider", options: [model, "other"], thinkingOptions: ["low", "high"] },
};

declare global {
  interface Window {
    workspaceAccessFixture: { readonly changes: readonly unknown[] };
  }
}

window.workspaceAccessFixture = { changes };

function Fixture() {
  const settings = useChatViewSettings(view.id, primary.id, "primary");
  const [value, setValue] = useState<WorkspaceAccessLevel>(query.has("full") ? "full" : query.has("autoLevel") ? "auto" : "strict");
  const option: StartOptionState = {
    id: WORKSPACE_ACCESS_OPTION_ID, owner: "ragents.workspace", value,
    presentation: { kind: "workspace-access", machine, commandIsolation: query.has("windows") ? "unsupported" : query.has("disconnected") ? "unknown" : "isolated", autoAvailable: query.has("auto"), unrestrictedDisabledReason: reason }, selectable: true, locked: false, chosen: false,
  };
  return <main className="flex min-h-screen flex-col gap-4 bg-background p-6 text-foreground">
    <div className="mt-auto" aria-label="Composer toolbar">
      <QuasselHost><ComposerToolbar onSend={() => {}} running onStop={() => {}} rows={1}
        toolbarLeft={<>
          <AddresseeControl actors={view.actors} selected={primary} view={view} onSelect={() => {}} />
          <ChatViewSwitches settings={{ ...settings, detailSelectable: true }} />
        </>}
        toolbarRight={<>
          <ContextUsageControl usage={undefined} />
          <ModelControl disabled={false} machines="all" option={modelOption} setValue={async () => {}}
            error={query.has("failure") ? "The model change failed. Choose an available model and try again." : undefined} />
          <AccessControl disabled={query.has("locked")} error={undefined} machines="all" option={option} setValue={async (next) => {
            changes.push(next);
            if (isWorkspaceAccessLevel(next)) setValue(next);
          }} />
        </>} /></QuasselHost>
    </div>
    <dl><AccessBadge option={option} session={session} /></dl>
  </main>;
}

initializeTheme(window);
initializeAppearance(window);
createRoot(document.getElementById("root")!).render(<Fixture />);
