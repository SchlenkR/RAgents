import { createRoot } from "react-dom/client";
import { useState } from "react";
import { ChatInputToolbar, ChatMessages, ChatPanel, type Message } from "@schlenkr/quassel";
import { createAccessContext } from "../../../packages/ragents/src/access";
import { askTitleOf, type AskPayload, type QuestionAnswer } from "../../../plugins/ragents.ask/ask-payload";
import { webPlugin as askWebPlugin } from "../../../plugins/ragents.ask/web/index";
import { webPlugin as todoWebPlugin } from "../../../plugins/ragents.todo/web/index";
import { WORKSPACE_METADATA_ID } from "../../../plugins/ragents.workspace/contract";
import { webPlugin as workspaceWebPlugin } from "../../../plugins/ragents.workspace/web/index";
import { ActorRunPanelChat } from "../../../plugins/ragents.orchestration/web/run-panel/RunPanel";
import { OrchestrationRunPanel } from "../../../plugins/ragents.orchestration/web/run-panel/RunPanel";
import { AccessContext } from "../src/AccessContext";
import { QuasselHost } from "@ragents/ui/chat/QuasselHost.tsx";
import { ChatStepsProvider, defaultChatDisplayPolicy, inputBarFor, PluginRegistry, PluginSessionProviders, useActionDescriber, useActionRenderer, type ChatDisplayOptions, type SessionContext, type WebPlugin } from "../src/PluginRegistry";
import { createBrowserHost, RunPanelHostProvider } from "../src/run-panel/host";
import type { RunAction, RunView } from "../src/run-view";
import "../src/ui/tailwind.css";

declare global {
  interface Window {
    barFixture: { calls: Array<[string, Record<string, unknown>]>; resolve: () => void; answers: Record<string, unknown[]> };
  }
}

const params = new URLSearchParams(location.search);
const runId = params.get("run") ?? "bar";
const at = "2026-09-29T10:00:00Z";
const lifecycle = params.get("idle") === "1" ? { kind: "idle", since: at } as const : { kind: "running", turnId: "turn", inputId: "input", startedAt: at } as const;
const period = {
  question: "Which review period applies?", header: "Period", multiSelect: false,
  options: [{ label: "3 days", description: "" }, { label: "14 days", description: "" }, { label: "30 days", description: "" }],
};
const several = params.get("questions") === "several";
const payload: AskPayload = { questions: several ? [
  { ...period, options: period.options.map((option) => ({ ...option, description: `Review within ${option.label}` })) },
  { question: "Which checks run first?", header: "Checks", multiSelect: true,
    options: [{ label: "lint", description: "Style rules" }, { label: "tests", description: "Unit tests" }, { label: "build", description: "Full build" }] },
  { question: "Who reviews the change?", header: "Reviewer", multiSelect: false,
    options: [{ label: "Domain lead", description: "Knows the rules" }, { label: "Second developer", description: "Knows the code" }] },
] : [period] };
const answers: readonly QuestionAnswer[] = several
  ? [{ selected: ["14 days"] }, { selected: ["lint", "tests"] }, { text: "Someone from QA" }]
  : [{ selected: ["14 days"] }];
const question: RunAction = {
  id: "review-window", askedBy: "worker", owner: "ragents.ask", title: askTitleOf(payload.questions), description: null,
  payload,
  parameters: {}, input: null, status: "pending", proposedAt: at, resolvedAt: null, resolvedBy: null, result: null,
};
const todos = [
  { content: "Read the log", status: "completed", activeForm: "Reading the log" },
  { content: "Check the policy", status: "in_progress", activeForm: "Checking the policy" },
  { content: "Write the summary", status: "pending", activeForm: "Writing the summary" },
];
const history: Message[] = Array.from({ length: 12 }, (_, index) => ({ key: `answer-${index}`, role: "assistant", text: `Answer ${index}: ${"Text in the history. ".repeat(15)}`, closed: true }));
const extraEntries = (): WebPlugin[] => params.get("entries") === "many" ? [{
  id: "fixture.extra",
  inputBarEntries: [
    { id: "fixture.changes", order: 200, entry: () => ({ label: "Changes", count: 3, summary: "docs/release-notes.md", content: <p>Three files changed.</p> }) },
    { id: "fixture.agents", order: 300, entry: () => ({ label: "Agents", count: 2, summary: "2 running", content: <p>Two agents are running.</p> }) },
    { id: "fixture.checks", order: 400, entry: () => ({ label: "Checks", count: 1, summary: "Link check running", content: <p>One check is running.</p> }) },
  ],
}] : [];
const registry = new PluginRegistry({ brand: { title: "Bar" }, product: { id: "bar", title: "Bar" }, startEntries: [], plugins: [askWebPlugin, todoWebPlugin, ...(params.has("folders") ? [workspaceWebPlugin] : []), ...extraEntries()] }, new Map());
const navigation = { activeTabId: "", openTab() {}, revealEntity: () => false, selectionFor: () => undefined, openRun: (id: string) => { window.barFixture.calls.push(["open", { runId: id }]); } };
const workstation = params.has("folders") ? { id: "vscode-1", label: "Notebook", folders: params.get("folders")!.split(",") } : undefined;
const metadata = { [WORKSPACE_METADATA_ID]: { binding: { machine: "server", folder: "fresh" }, summary: "New folder", folders: [], continuable: true } };
const access = createAccessContext({ enabled: true, user: { id: "operator", label: "Operator", rights: params.get("access") === "read" ? ["runs.read", "runs.inspect"] : ["runs.read", "runs.write", "runs.inspect"] } });
const host = createBrowserHost(window);

const sessionFor = (answered: boolean): SessionContext => {
  const view: RunView = {
    id: runId, revision: 1, title: "Bar", ownerId: "owner", primaryActorId: "primary", createdAt: at, forkedFrom: null,
    actors: [
      { id: "owner", kind: "human", handle: "owner", displayName: "Owner", grants: [], createdAt: at },
      { id: "primary", kind: "agent", handle: "coordinator", displayName: "Coordinator", grants: [], createdAt: at, lifecycle },
      { id: "worker", kind: "agent", handle: "reviewer", displayName: "Reviewer", grants: [], createdAt: at, createdBy: "primary", lifecycle },
    ],
    inputs: [], turns: [], subscriptions: [], artifacts: [],
    pluginStates: params.get("todos") === "none" ? [] : ["primary", "worker"].map((actorId) => ({ pluginId: "ragents.todo", scope: { kind: "actor" as const, actorId }, state: { todos }, updatedAt: at })),
    actions: [answered ? { ...question, status: "approved", resolvedAt: at, resolvedBy: "operator", result: { answers } } : question],
  };
  const action: Message = { key: question.id, role: "action", text: question.title, closed: true, action: {
    actionId: question.id, owner: question.owner, payload: question.payload, ...answered ? { status: "approved", result: { answers } } : {},
  } };
  const conversation = [...history, action];
  return {
    connected: true, pluginEvents: [], runView: view, running: params.get("idle") !== "1", messages: conversation, actorConversations: { worker: conversation }, workstation,
    session: { id: runId, title: "Bar", updatedAt: 0, metadata }, send: async () => {}, start: async () => {},
  };
};

function Chat({ options, session }: { options: ChatDisplayOptions; session: SessionContext }) {
  const renderAction = useActionRenderer();
  const describeAction = useActionDescriber();
  const bar = inputBarFor(registry.inputBarEntries, { actorId: "primary", navigation, session });
  return <ChatPanel bar={bar} className={`min-h-0 flex-1 ${options.chatElementClassName ?? ""}`} composer={<ChatInputToolbar maxRows={4} onSend={() => {}} rows={1} toolbarLeft={options.toolbarLeft} />}>
    <ChatMessages
      describeAction={describeAction}
      messages={session.messages}
      onDismissAction={(actionId) => window.barFixture.calls.push(["dismiss", { actionId }])}
      renderAction={renderAction}
      running={session.running}
      scrollerRef={options.chatScrollerRef}
    />
  </ChatPanel>;
}

function Fixture() {
  const [answered, setAnswered] = useState(params.get("status") === "approved");
  window.barFixture.resolve = () => setAnswered(true);
  const session = sessionFor(answered);
  const view = session.runView as RunView;
  return <AccessContext.Provider value={{ ...access, logout: async () => {} }}><QuasselHost><ChatStepsProvider policy={defaultChatDisplayPolicy}>
    <PluginSessionProviders navigation={navigation} registry={registry} session={session}><RunPanelHostProvider value={host}>
      {params.get("scene") === "chat" ? <section aria-label="Chat" className="flex min-h-0 min-w-0 flex-1 flex-col"><Chat options={{}} session={session} /></section> : params.get("scene") === "actor"
        ? <div className="flex min-h-0 flex-1 flex-col" data-fixture="actor">
          <ActorRunPanelChat actor={view.actors[2]} cardSections={registry.cardSections} inputBarEntries={registry.inputBarEntries} navigation={navigation} onNavigate={() => {}} session={session} view={view} />
        </div>
        : <OrchestrationRunPanel
          cardSections={registry.cardSections} inputBarEntries={registry.inputBarEntries} navigation={navigation} session={session} statusContainer={null} tabIds={[]} toolbarContainer={null}
          renderChat={(options = {}) => <Chat options={options} session={session} />}
          surfaceElements={[{ id: "mini", order: 0, select: () => [{ id: "mini", title: "Stage" }], Element: () => <div><button className="m-8 self-start" id="stage-button">Operate mini-app</button><input aria-label="App draft" /></div> }]}
        />}
    </RunPanelHostProvider></PluginSessionProviders>
  </ChatStepsProvider></QuasselHost></AccessContext.Provider>;
}

window.barFixture = { calls: [], resolve: () => {}, answers: {} };
createRoot(document.getElementById("root")!).render(<Fixture />);
