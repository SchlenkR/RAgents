import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createAccessContext } from "../../../packages/ragents/src/access";
import { AccessContext, RunAccessScope, useAccess } from "../src/AccessContext";
import type { SessionInfo } from "../src/api";
import { RunPanelHeader } from "../src/run-panel/RunPanelHeader";
import { ChatStepsProvider, PluginRegistry, useChatSteps, type SessionContext } from "../src/PluginRegistry";
import { ChatMessages, type Message, attachmentCapabilityError } from "@schlenkr/quassel";
import { PanelPage } from "../src/panel/PanelPage";
import { connectionEntriesOf } from "../src/StartMenu";
import { FlowInspector } from "../../../plugins/ragents.orchestration/web/FlowInspector";
import { ActorChat } from "../../../plugins/ragents.orchestration/web/ActorChat";
import type { RunActor, RunView } from "../src/run-view";

const operator = createAccessContext({ enabled: true, user: {
  id: "operator", label: "Operator", rights: ["runs.read", "runs.write"], startEntries: ["example.sync"],
} });
const renderRestricted = (children: ReactNode, rights: readonly string[] = []) => renderToStaticMarkup(createElement(AccessContext.Provider, {
  value: { ...createAccessContext({ enabled: true, user: { ...operator.user!, rights: [...operator.user!.rights, ...rights] } }), logout: async () => {} }, children,
}));

test("restricted home shows only the allowed setup without free chat, composer or technical metadata", () => {
  const registry = new PluginRegistry({
    brand: { title: "Example" }, product: { id: "example", title: "Example" }, plugins: [{ id: "example" }],
    startEntries: [
      { id: "example.sync", owner: "example", action: "script", title: "Sync", description: "Choose the projects.", agent: false },
      { id: "example.other", owner: "example", action: "script", title: "Other workflow", description: "Other task" },
      { id: "example.skill", owner: "example", action: "skill", skill: "skill", category: "Free", title: "Free task", description: "Start freely", prompt: "Private start task" },
    ],
  });
  const html = renderRestricted(createElement(PanelPage, { send: () => {}, state: { theme: "dark", page: "start", profileSuggestions: [], connections: [{
    name: "example", kind: "server", address: "http://localhost:4710", route: { kind: "server", host: "localhost:4710", localHost: false }, state: { kind: "connected" },
    runs: [], entries: connectionEntriesOf(registry, operator), canCreate: true, canCreateFree: operator.can("runs.create"),
  }] } }));
  assert.match(html, /Sync/);
  assert.doesNotMatch(html, />Workflows</);
  assert.match(html, /aria-label="Start Sync"/);
  assert.doesNotMatch(html.slice(html.indexOf('aria-label="Templates"')), /<button[^>]*disabled=""/, "the allowed template can start");
  assert.doesNotMatch(html, /textarea|New chat|Other workflow|Free task|Private start task|Run script|start-source|[Ss]tart options/);
});

test("restricted chat keeps messages and waiting actions while suppressing technical steps", () => {
  const Conversation = () => {
    const steps = useChatSteps();
    assert.equal(steps.selectable, false);
    assert.equal(steps.stepsExpandable, false);
    assert.equal(steps.mode("agents"), "current");
    return createElement(ChatMessages, { detailMode: steps.mode("agents"), stepsExpandable: steps.stepsExpandable, running: true,
      renderTool: () => assert.fail("Restricted chat must not invoke technical tool renderers"),
      toolArgumentsText: () => assert.fail("Restricted chat must not format technical tool arguments"), messages: [
      { key: "user", role: "user", text: "Please start" },
      { key: "answer", role: "assistant", text: "I am syncing the projects." },
      { key: "question", role: "action", text: "Which change to keep?", action: { actionId: "ask", owner: "ragents.ask", payload: { questions: [{ question: "Which change to keep?", header: "Choice", options: [{ label: "Ours", description: "" }, { label: "Theirs", description: "" }], multiSelect: false }] } } },
      { key: "thinking", role: "thinking", text: "Private thought" },
      { key: "tool", role: "tool", text: "internal_tool", tool: { id: "tool", name: "internal_tool", arguments: "private_argument" } },
    ] });
  };
  const html = renderRestricted(createElement(ChatStepsProvider, {
    policy: { modes: { primary: "full", agents: "full" }, selectable: true, stepsExpandable: true, stepsVisible: true },
  }, createElement(Conversation)));
  assert.match(html, /Please start/);
  assert.match(html, /I am syncing the projects/);
  assert.match(html, /Which change to keep/);
  assert.match(html, /data-state="running"[^>]*data-step="chip"/);
  assert.ok(html.includes(">Tool running</span>"));
  assert.match(html, /qsl:text-wave/);
  assert.doesNotMatch(html, /data-chat="working"/);
  assert.doesNotMatch(html, /Private thought|internal_tool|private_argument|aria-haspopup="dialog"|role="dialog"|data-step="detail"/);
});

test("restricted step policy respects hidden steps and explicit off for each scope", () => {
  const cases = [
    { policy: { modes: { primary: "current", agents: "current" } as const, selectable: true, stepsExpandable: true, stepsVisible: false }, expected: ["off", "off"] },
    { policy: { modes: { primary: "off", agents: "full" } as const, selectable: true, stepsExpandable: true, stepsVisible: true }, expected: ["off", "current"] },
    { policy: { modes: { primary: "full", agents: "off" } as const, selectable: true, stepsExpandable: true, stepsVisible: true }, expected: ["current", "off"] },
  ];
  for (const entry of cases) {
    const Probe = () => {
      const steps = useChatSteps();
      assert.deepEqual([steps.mode("primary"), steps.mode("agents")], entry.expected);
      assert.equal(steps.selectable, false);
      assert.equal(steps.stepsExpandable, false);
      return null;
    };
    renderRestricted(createElement(ChatStepsProvider, { policy: entry.policy }, createElement(Probe)));
  }
});

test("runs.steps lists the tool names and lets nobody open a step", () => {
  const Conversation = () => {
    const steps = useChatSteps();
    assert.deepEqual([steps.mode("primary"), steps.mode("agents"), steps.selectable, steps.stepsExpandable], ["grouped", "compact", false, false]);
    return createElement(ChatMessages, { detailMode: steps.mode("agents"), stepsExpandable: steps.stepsExpandable, messages: [
      { key: "thinking", role: "thinking", text: "", closed: true },
      { key: "tool", role: "tool", text: "read", closed: true, tool: { id: "tool", name: "read", arguments: "", result: "" } },
      { key: "answer", role: "assistant", text: "Done." },
    ] });
  };
  const html = renderRestricted(createElement(ChatStepsProvider, {
    policy: { modes: { primary: "full", agents: "compact" }, selectable: true, stepsExpandable: true, stepsVisible: true },
  }, createElement(Conversation)), ["runs.steps"]);
  assert.match(html, />read</);
  assert.doesNotMatch(html, /Tool running|aria-haspopup="dialog"|data-step="detail"/);
});

test("restricted actor chat shows empty redacted active phase chips without an inspect right", () => {
  const actor = { id: "agent", handle: "helper", displayName: "Helper", kind: "agent", grants: [], lifecycle: { kind: "running", turnId: "turn", inputId: "input" } } as unknown as RunActor;
  const view = { id: "run", ownerId: "owner", primaryActorId: actor.id, actors: [actor], inputs: [], turns: [], actions: [], subscriptions: [], artifacts: [], pluginStates: [] } as unknown as RunView;
  const policy = { modes: { primary: "current", agents: "current" } as const, selectable: false, stepsExpandable: false, stepsVisible: true };
  const cases: { message: Message; label: string }[] = [
    { message: { key: "thinking", role: "thinking", text: "" }, label: "Thinking" },
    { message: { key: "tool", role: "tool", text: "", tool: { id: "tool", name: "", arguments: "" } }, label: "Tool running" },
  ];
  for (const { message, label } of cases) {
    const html = renderRestricted(createElement(ChatStepsProvider, { policy }, createElement(ActorChat, {
      actor, view, presentation: "panel", primaryMessages: [message], running: true, onNavigate: () => {},
    })));
    assert.match(html, /data-step="row"/);
    assert.match(html, /data-step="chip"/);
    assert.ok(html.includes(`>${label}</span>`));
    assert.match(html, /qsl:text-wave/);
    assert.doesNotMatch(html, /data-chat="working"/);
    assert.doesNotMatch(html, /<button|aria-haspopup|role="dialog"|data-step="detail"/);
  }
});

test("restricted actor popout has a working composer without technical inspector tabs", () => {
  const actor = { id: "agent", handle: "helper", displayName: "Helper", kind: "agent", grants: [], lifecycle: { kind: "idle" },
    prompt: "Private instructions", toolNames: ["internal_tool"], execution: { driver: { kind: "agent", config: { model: "private-model", provider: "private-provider" } } },
  } as unknown as RunActor;
  const view = { id: "run", ownerId: "owner", primaryActorId: actor.id, actors: [actor], inputs: [], turns: [], actions: [], subscriptions: [], artifacts: [], pluginStates: [] } as unknown as RunView;
  const html = renderRestricted(createElement(FlowInspector, { view, selection: { type: "actor", id: actor.id },
    canGoBack: false, composerVisible: true, onNavigate: () => {}, onBack: () => {}, primaryMessages: [], primaryRunning: false,
  }));
  assert.match(html, /Helper/);
  assert.match(html, /textarea/);
  assert.doesNotMatch(html, /private-model|private-provider|Private instructions|internal_tool|Actor views|Source code|Thinking level|Cost/);
});

test("attachment rejection with a hidden model gives an actionable message without model controls", () => {
  const error = attachmentCapabilityError([{ name: "photo.png", mediaType: "image/png" }], { input: ["text"], model: "" });
  assert.match(error ?? "", /photo.png.*Remove the attachment/);
  assert.doesNotMatch(error ?? "", /model/i);
});

const headerOf = (session: SessionInfo, operable = session.operable !== false) => {
  const registry = new PluginRegistry({ brand: { title: "Example" }, product: { id: "example", title: "Example" }, plugins: [{ id: "example" }], startEntries: [] });
  const context = { session, connected: true, pluginEvents: [], messages: [], runView: undefined, running: false, send: async () => {}, start: async () => {} } as SessionContext;
  const navigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined };
  return renderRestricted(createElement(RunAccessScope, { operable }, createElement(RunPanelHeader, {
    attention: undefined, contributions: [], navigation, registry, runError: undefined, session: context, working: false,
  })));
};

test("a run the viewer only watches behaves below it as without runs.write, while every other right stays", () => {
  const Probe = () => createElement("span", null, ["runs.read", "runs.write"].map((right) => `${right}=${useAccess().can(right)}`).join(" "));
  const probe = (operable: boolean) => renderRestricted(createElement(RunAccessScope, { operable }, createElement(Probe)));
  assert.match(probe(false), /runs\.read=true runs\.write=false/);
  assert.match(probe(true), /runs\.read=true runs\.write=true/);
  const own = headerOf({ id: "run", title: "Review", updatedAt: 0, operable: true });
  assert.match(own, /aria-label="Run script"/);
  const viewed = headerOf({ id: "run", title: "Review", updatedAt: 0, operable: false, sharedAccess: "read" });
  assert.doesNotMatch(viewed, /aria-label="Run script"/, "no run scripts in a run the viewer only watches");
});

test("the run header offers Share to whoever may share and tells a sharee what the share permits", () => {
  const owner = headerOf({ id: "run", title: "Review", updatedAt: 0, operable: true, canShare: true });
  assert.deepEqual([...owner.matchAll(/data-collapsed="" data-header-label="actions">([^<]+)/g)].map((match) => match[1]), ["Share", "Run script"]);
  assert.match(owner, /<button(?=[^>]*aria-label="Share")(?=[^>]*aria-description="Share run")[^>]*>/);
  assert.match(headerOf({ id: "run", title: "Review", updatedAt: 0, operable: true, canShare: true, shared: true }), /aria-description="Shared - change whom the run is shared with"/);
  const viewer = headerOf({ id: "run", title: "Review", updatedAt: 0, operable: false, sharedAccess: "read" });
  assert.match(viewer, /aria-description="Show run details\. Shared with you - view only"/);
  assert.match(viewer, /aria-label="Shared with you - view only"[^>]*><svg.*?<\/svg><span[^>]*>View only</);
  assert.doesNotMatch(viewer, /aria-label="Share"/);
  const member = headerOf({ id: "run", title: "Review", updatedAt: 0, operable: true, sharedAccess: "write" });
  assert.match(member, /aria-label="Shared with you - can operate"[^>]*><svg.*?<\/svg><span[^>]*>Shared</);
  assert.doesNotMatch(headerOf({ id: "run", title: "Review", updatedAt: 0, operable: true }), /aria-label="Share"|View only/);
});

test("header contributions placed in the bar stand next to Share, the others stay in the run details", () => {
  const registry = new PluginRegistry({ brand: { title: "Example" }, product: { id: "example", title: "Example" }, plugins: [{ id: "example" }], startEntries: [] });
  const session = { session: { id: "run", title: "Review", updatedAt: 0, canShare: true }, connected: true, pluginEvents: [], messages: [], runView: undefined, running: false, send: async () => {}, start: async () => {} } as SessionContext;
  const navigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined };
  const contributions = [
    { id: "example.bar", placement: "bar" as const, order: 1, Header: () => createElement("button", { type: "button" }, "Bar contribution") },
    { id: "example.details", order: 2, Header: () => createElement("span", null, "Details contribution") },
  ];
  const html = renderRestricted(createElement(RunPanelHeader, { attention: undefined, contributions, navigation, registry, runError: undefined, session, working: false }));
  assert.match(html, /Bar contribution<\/button><button[^>]*aria-label="Share"/);
  assert.doesNotMatch(html, /Details contribution/, "the closed run details render nothing");
});
