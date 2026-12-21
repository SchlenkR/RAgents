import { ActorRunPanelChat } from "../../../plugins/ragents.orchestration/web/run-panel/RunPanel";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatStepsProvider, defaultChatDisplayPolicy, PluginRegistry, PluginSessionProviders, useActionRenderer, type SessionContext, type SessionNavigation } from "../src/PluginRegistry";
import { ActorChat } from "../../../plugins/ragents.orchestration/web/ActorChat";
import { DocumentToolCall, documentMessagesFrom, documentsFrom } from "../../../plugins/ragents.documents/web/DocumentViewer";
import { ActorChatControls } from "../../../plugins/ragents.orchestration/web/ActorChatControls";
import { webPlugin as askWebPlugin } from "../../../plugins/ragents.ask/web/index";
import { AccessContext } from "../src/AccessContext";
import { createAccessContext } from "../../../packages/ragents/src/access";
import { Chat as AppChat, ChatMessages as AppChatMessages } from "../../../packages/ui/src/actor-programs/client-ui/index";
import type { ChatConnection } from "../../../packages/ui/src/actor-programs/client-ui/contracts";
import { ChatMessages, type Message, type PendingAction } from "@schlenkr/quassel";
import { chatSnapshotOf, resolveChatActor } from "../../../plugins/ragents.actor-programs/web/chat-state";
import { RUN_APP_CHAT_SEND, RUN_APP_CHAT_WATCH, validateRunAppBridgeRequest } from "../../../plugins/ragents.actor-programs/web/bridge";
import { actorChatMessages, actorConversation } from "../src/actor-conversation";
import type { RunAction, RunActor, RunView } from "../src/run-view";

const actor = (id: string, handle: string, kind: RunActor["kind"]): RunActor => ({
  id, handle, kind, displayName: handle, grants: [], createdAt: "2026-09-06T10:00:00Z", lifecycle: { kind: "idle", since: "2026-09-06T10:00:00Z" },
});
const primary = actor("main-agent", "coordinator", "agent");
const worker = actor("worker-agent", "reviewer", "agent");
const view: RunView = {
  id: "sample-run", ownerId: "owner", primaryActorId: primary.id, title: "Test", createdAt: "2026-09-06T10:00:00Z", revision: 12,
  actors: [actor("owner", "user", "human"), primary, worker],
  inputs: [
    { id: "input-2", actorId: worker.id, content: "Continue", artifactIds: [], sourceEventIds: [], subscriptionId: null, enqueuedBy: primary.id, enqueuedAt: "2026-09-06T10:02:00Z", sequence: 8, lifecycle: { kind: "pending" } },
    { id: "input-1", actorId: worker.id, content: "Check the text", artifactIds: [], sourceEventIds: [], subscriptionId: null, enqueuedBy: "owner", enqueuedAt: "2026-09-06T10:00:00Z", sequence: 3, lifecycle: { kind: "claimed", turnId: "turn-1", steered: false } },
    { id: "discarded", actorId: worker.id, content: "Discarded", artifactIds: [], sourceEventIds: [], subscriptionId: null, enqueuedBy: "owner", enqueuedAt: "2026-09-06T10:00:00Z", sequence: 9, lifecycle: { kind: "discarded", at: "2026-09-06T10:03:00Z", reason: "Stop" } },
  ],
  turns: [{ id: "turn-1", actorId: worker.id, inputId: "input-1", status: "completed", startedAt: "2026-09-06T10:00:00Z", finishedAt: "2026-09-06T10:01:00Z", reason: null, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, outputs: [{ sequence: 6, text: "Checked", occurredAt: "2026-09-06T10:01:00Z" }] }],
  subscriptions: [], pluginStates: [], actions: [], artifacts: [],
};
const session = (overrides: Partial<SessionContext> = {}): SessionContext => ({
  connected: true, pluginEvents: [], messages: [{ key: "streamed", role: "assistant", text: "Not done yet" }],
  running: true, session: { id: view.id, title: view.title, updatedAt: 0 }, runView: view,
  send: async () => {}, start: async () => {}, respond: async () => {}, ...overrides,
});

test("actor chats share the inspector's ordered conversation and exclude discarded inputs", () => {
  const messages = actorConversation(view, worker);
  assert.deepEqual(messages.map((entry) => entry.text), ["Check the text", "Checked", "Continue"]);
  assert.deepEqual(messages.map((entry) => entry.role), ["user", "assistant", "assistant"]);
  assert.deepEqual(messages.map((entry) => entry.sender), [view.ownerId, worker.id, primary.id]);
  assert.equal(messages[2].bubble?.label, "Delivered by @coordinator");
  assert.deepEqual(chatSnapshotOf(session(), "@reviewer").messages, messages);
  assert.equal(chatSnapshotOf(session(), "@reviewer").owner, worker.id);
  assert.equal(chatSnapshotOf(session(), "@reviewer").running, false);
});

test("fallback actor chats hide background inputs without hiding their answers", () => {
  const background: RunView = {
    ...view,
    inputs: view.inputs.map((input) => input.id === "input-1" ? { ...input, presentation: "background" } : input),
  };
  const messages = actorConversation(background, worker);
  assert.deepEqual(messages.map((message) => message.text), ["Checked", "Continue"]);
  assert.deepEqual(messages.map((message) => message.sender), [worker.id, primary.id]);
  assert.deepEqual(chatSnapshotOf(session({ runView: background }), "@reviewer").messages, messages);
  assert.equal(view.inputs.find((input) => input.id === "input-1")?.presentation, undefined);
});

test("primary chats retain streaming text and follow the selected primary actor", () => {
  assert.equal(chatSnapshotOf(session(), "primary").messages[0].text, "Not done yet");
  assert.equal(chatSnapshotOf(session(), "primary").messages[0].sender, primary.id);
  assert.equal(chatSnapshotOf(session(), "primary").owner, primary.id);
  assert.equal(chatSnapshotOf(session(), "primary").running, true);
  const switched = session({ runView: { ...view, primaryActorId: worker.id } });
  assert.equal(resolveChatActor(switched, "primary").actor.id, worker.id);
  assert.equal(chatSnapshotOf(switched, "primary").owner, worker.id);
  assert.equal(chatSnapshotOf(switched, "primary").messages[0].sender, worker.id);
});

test("primary actor messages retain live content while identifying human and assistant senders", () => {
  const messages: Message[] = [
    { key: "human", role: "user", text: "Check", closed: true },
    { key: "thinking", role: "thinking", text: "Thinking it over" },
    { key: "streamed", role: "assistant", text: "Not done yet", closed: false },
  ];
  const rendered = actorChatMessages(view, primary, messages);
  assert.deepEqual(rendered, [
    { ...messages[0], sender: view.ownerId }, messages[1], { ...messages[2], sender: primary.id },
  ]);
  assert.equal(messages[0].sender, undefined);
  assert.equal(messages[2].sender, undefined);
  assert.deepEqual(actorChatMessages(view, worker, messages), actorConversation(view, worker));
});

test("chat owner suppresses only matching sender bubbles and preserves the same conversation", () => {
  const messages: Message[] = [
    { key: "human", role: "user", sender: "human", text: "Question" },
    { key: "reviewer", role: "assistant", sender: "reviewer", text: "**Answer**", bubble: { label: "Same name", color: "#123456", side: "end" } },
    { key: "coordinator", role: "assistant", sender: "coordinator", text: "Addendum", bubble: { label: "Same name", color: "#abcdef", side: "start" } },
    { key: "anonymous", role: "assistant", text: "Without ID", bubble: { label: "reviewer", color: "#654321", side: "start" } },
  ];
  const original = structuredClone(messages);
  const render = (owner?: string | null) => renderToStaticMarkup(createElement(ChatMessages, { messages, owner }));
  const defaults = render();
  assert.equal(render(null), defaults);
  assert.equal(render("Same name"), defaults);
  assert.match(defaults, /data-message="user"/);
  const reviewer = render("reviewer");
  assert.doesNotMatch(reviewer, /background:#123456/);
  assert.match(reviewer, /data-message="answer"[^>]*>(<div[^>]*>)*<p[^>]*><strong[^>]*>Answer<\/strong>/);
  assert.match(reviewer, /background:#abcdef/);
  assert.match(reviewer, /background:#654321/);
  assert.match(reviewer, /data-message="user"/);
  const coordinator = render("coordinator");
  assert.match(coordinator, /background:#123456/);
  assert.doesNotMatch(coordinator, /background:#abcdef/);
  const human = render("human");
  assert.doesNotMatch(human, /data-message="user"/);
  assert.match(human, /background:#123456/);
  assert.equal(render(), defaults);
  assert.deepEqual(messages, original);
});

test("chat owner retains attachment-only messages and leaves special rows unchanged", () => {
  for (const role of ["user", "assistant"] as const) {
    const html = renderToStaticMarkup(createElement(ChatMessages, { owner: "reviewer", messages: [
      { key: role, role, sender: "reviewer", text: "", attachments: [{ name: "notes.txt", mediaType: "text/plain", size: 12, url: "/notes.txt" }],
        ...(role === "assistant" ? { bubble: { label: "Review", color: "#123456", side: "end" as const } } : {}) },
    ] }));
    assert.match(html, /data-message="answer"/);
    assert.match(html, /download="notes.txt"/);
    assert.doesNotMatch(html, /data-message="user"|data-message="bubble"|background:#123456/);
  }
  const messages: Message[] = [
    { key: "tool", role: "tool", sender: "reviewer", text: "Reading", tool: { id: "read", name: "read", arguments: "{}", result: "Done" } },
    { key: "thinking", role: "thinking", sender: "reviewer", text: "Thinking it over" },
    { key: "system", role: "system", sender: "reviewer", text: "Interrupted" },
    { key: "question", role: "question", sender: "reviewer", text: "Which color?", question: { callId: "color", options: ["Blue", "Red"] } },
  ];
  const render = (owner?: string) => renderToStaticMarkup(createElement(ChatMessages, { messages, owner, detailMode: "full" }));
  assert.equal(render("reviewer"), render());
});

test("chat targets are same-run handles; stopped or disconnected actors retain history and reject input", () => {
  assert.throws(() => resolveChatActor(session(), "worker-agent"), /Allowed are primary/);
  assert.throws(() => resolveChatActor(session(), "@user"), /Allowed are primary/);
  assert.throws(() => resolveChatActor(session({ runView: { ...view, id: "other-run" } }), "primary"), /run view/);
  assert.match(chatSnapshotOf(session({ connected: false }), "@reviewer").error ?? "", /interrupted/);
  const stopped = session({ runView: { ...view, actors: [primary, { ...worker, lifecycle: { kind: "stopped", stoppedAt: "2026-09-06T10:03:00Z", reason: "Stop" } }] } });
  assert.match(chatSnapshotOf(stopped, "@reviewer").error ?? "", /stopped/);
  assert.equal(chatSnapshotOf(stopped, "@reviewer").messages.length, 3);
});

test("the chat bridge validates target and input and does not accept a caller-supplied run", () => {
  const common = { version: 1, requestId: "request-1", actor: "@reviewer" };
  assert.equal(validateRunAppBridgeRequest({ ...common, type: RUN_APP_CHAT_WATCH }).ok, true);
  assert.deepEqual(validateRunAppBridgeRequest({ ...common, type: RUN_APP_CHAT_SEND, text: " Hello ", runId: "other-run" }), {
    ok: true, request: { ...common, type: RUN_APP_CHAT_SEND, text: "Hello" },
  });
  for (const input of ["", " ", "x".repeat(65536), null]) {
    assert.equal(validateRunAppBridgeRequest({ ...common, type: RUN_APP_CHAT_SEND, text: input }).ok, false);
  }
  assert.equal(validateRunAppBridgeRequest({ ...common, type: RUN_APP_CHAT_WATCH, actor: "../other-run" }).ok, false);
});

test("the chat bridge takes every actor address the run resolves: room-qualified, dotted handles of older journals, long handles, and primary", () => {
  const roomed = { ...actor("room-reviewer", "reviewer", "agent"), room: "review" };
  const legacy = actor("legacy-lead", "team.lead", "agent");
  const long = actor("long-name", "a".repeat(65), "agent");
  const rooms = session({ runView: { ...view, actors: [...view.actors, roomed, legacy, long] } });
  const target = (actor: string) => {
    const validated = validateRunAppBridgeRequest({ version: 1, requestId: "request-2", type: RUN_APP_CHAT_WATCH, actor });
    return !validated.ok ? validated.error : "actor" in validated.request ? resolveChatActor(rooms, validated.request.actor).actor.id : "no chat request";
  };
  assert.equal(target("@review.reviewer"), roomed.id);
  assert.equal(target("@Review.Reviewer"), roomed.id);
  assert.equal(target("review.reviewer"), roomed.id);
  assert.equal(target("@team.lead"), legacy.id);
  assert.equal(target(`@${"a".repeat(65)}`), long.id);
  assert.equal(target("@reviewer"), worker.id, "from a surface for people a bare name means the main room");
  assert.equal(target("primary"), primary.id);
  for (const invalid of ["../other-run", "@.reviewer", "review/reviewer", "@", " ", "review reviewer"]) {
    assert.match(String(target(invalid)), /must be primary or an actor address/, invalid);
  }
});

test("the chat bridge accepts attachment-only input and rejects invalid or oversized files", () => {
  const common = { version: 1, requestId: "attachment-1", actor: "primary", type: RUN_APP_CHAT_SEND, text: "" };
  const attachment = { name: "notes.txt", mediaType: "text/plain", data: "aGk=" };
  assert.deepEqual(validateRunAppBridgeRequest({ ...common, attachments: [attachment] }), {
    ok: true, request: { ...common, attachments: [attachment] },
  });
  for (const attachments of [null, [null], [{ ...attachment, name: "../private.txt" }],
    [{ ...attachment, data: "not base64" }], Array(9).fill(attachment),
    [{ ...attachment, data: "A".repeat(28 * 1024 * 1024) }]]) {
    const result = validateRunAppBridgeRequest({ ...common, attachments });
    assert.equal(result.ok, false);
  }
});

test("actor history retains attachment-only inputs and run-scoped download metadata", () => {
  const artifact = { id: "document-1", title: "photo.png", mediaType: "image/png", size: 68,
    hash: "a".repeat(64), createdBy: "owner", createdAt: "2026-09-06T10:00:00Z", previousVersionId: null };
  const state = { ...view, artifacts: [artifact], inputs: [{ ...view.inputs[1], content: "", artifactIds: [artifact.id] }] };
  const message = actorConversation(state, worker)[0];
  assert.equal(message.text, "");
  assert.deepEqual(message.attachments, [{ name: "photo.png", mediaType: "image/png", size: 68,
    url: "/chat/sample-run/attachments/document-1" }]);
});


test("actor chats show localized days in the panel, inspector and mini-apps", () => {
  const at = "2026-09-22T14:05:00Z";
  const messages: Message[] = [{ key: "answer", role: "assistant", sender: worker.id, text: "Checked", at, closed: true }];
  const renderActor = (display: string) => renderToStaticMarkup(createElement(ActorChat, {
    actor: worker, view, presentation: "inspector", display, conversation: messages, onNavigate: () => {},
  }));
  const panel = renderActor("panel");
  assert.match(panel, /data-footer="pinned"/);
  assert.match(panel, /data-chat="day-separator"/);
  assert.ok(panel.includes(new Intl.DateTimeFormat(navigator.language, { dateStyle: "long" }).format(new Date(at))));
  for (const html of [
    renderActor("inspector"),
    renderToStaticMarkup(createElement(AppChat, { messages, showTimestamps: true })),
    renderToStaticMarkup(createElement(AppChatMessages, { messages, showTimestamps: true })),
  ]) {
    assert.match(html, /data-footer="pinned"/);
    assert.match(html, /data-chat="day-separator"/);
  }
});

test("LLM panel chats retain the conversation and expose the shared permanent composer", () => {
  const html = renderToStaticMarkup(createElement(ActorRunPanelChat, { actor: worker, view, session: session(), navigation: {} as SessionNavigation, cardSections: [], inputBarEntries: [], onNavigate: () => {} }));
  assert.match(html, /Check the text/);
  assert.match(html, /Checked/);
  assert.match(html, /data-chat="composer"/);
  assert.match(html, /<textarea[^>]*aria-label="Message to @reviewer/);
  assert.match(html, /aria-label="Attach files"/);
  assert.equal((html.match(/<textarea/g) ?? []).length, 1);
  assert.doesNotMatch(html, /Select model|Thinking level|Pin|<select/);
});

const questionAction: RunAction = { id: "review-window", askedBy: worker.id, owner: "ragents.ask", title: "Which review period applies?",
  description: "Both variants are possible in terms of content.", payload: { questions: [{ question: "Which review period applies?", header: "Period",
    options: [{ label: "3 days", description: "Short review" }, { label: "14 days", description: "" }], multiSelect: false }] },
  parameters: {}, input: null, status: "pending", proposedAt: "now", resolvedAt: null, resolvedBy: null, result: null };
const askRegistry = new PluginRegistry({ brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [], plugins: [askWebPlugin] }, new Map());
const panelNavigation: SessionNavigation = { activeTabId: "", openTab: () => {}, revealEntity: () => false, selectionFor: () => undefined };
const questionPanelSession = (status: RunAction["status"]) => {
  const currentView = { ...view, actions: [{ ...questionAction, status }, { ...questionAction, id: "other-question", askedBy: primary.id, title: "Foreign question" }] };
  return session({ runView: currentView, actorConversations: { [worker.id]: [
    { key: "message", role: "assistant", sender: worker.id, text: "I need a decision." },
    { key: questionAction.id, role: "action", text: questionAction.title, action: {
      actionId: questionAction.id, owner: "ragents.ask", payload: questionAction.payload,
      ...(status === "approved" ? { status: "approved" as const, result: { answers: [{ selected: ["14 days"] }] } } : {}),
    } },
  ] } });
};
const withAskPlugin = (writable: boolean, panelSession: SessionContext, content: ReturnType<typeof createElement>) => {
  const access = createAccessContext({ enabled: true, user: { id: "operator", label: "Operator", rights: writable ? ["runs.read", "runs.write"] : ["runs.read"] } });
  return renderToStaticMarkup(createElement(AccessContext.Provider, { value: { ...access, logout: async () => {} } },
    createElement(ChatStepsProvider, { policy: defaultChatDisplayPolicy },
      createElement(PluginSessionProviders, { navigation: panelNavigation, registry: askRegistry, session: panelSession }, content))));
};
const renderQuestionPanel = (writable: boolean, status: RunAction["status"] = "pending") => {
  const panelSession = questionPanelSession(status);
  return withAskPlugin(writable, panelSession, createElement(ActorRunPanelChat, {
    actor: worker, view: panelSession.runView as RunView, session: panelSession, navigation: panelNavigation, onNavigate: () => {}, cardSections: askRegistry.cardSections, inputBarEntries: askRegistry.inputBarEntries,
  }));
};
const renderOpenQuestionAction = (writable: boolean, action: PendingAction = { actionId: questionAction.id, owner: "ragents.ask", payload: questionAction.payload }, text = questionAction.title) => {
  function OpenQuestion() {
    return useActionRenderer()(action, text);
  }
  return withAskPlugin(writable, questionPanelSession("pending"), createElement(OpenQuestion));
};

test("an open question leaves the chat transcript for the input bar and no longer needs a card section", () => {
  assert.deepEqual(askRegistry.cardSections, []);
  const html = renderQuestionPanel(true);
  assert.match(html, /I need a decision/);
  assert.match(html, /data-chat="composer"/);
  assert.match(html, /<textarea[^>]*aria-label="Message to @reviewer/);
  assert.doesNotMatch(html, /<textarea[^>]*disabled/);
  assert.doesNotMatch(html, /Which review period applies|data-question=|waiting for input|Foreign question|Select model|Thinking level/);
  assert.doesNotMatch(html, /data-slot="card-sections"[^>]*>[^<]/);
});

test("the chat renders an open question through the ask view, answerable only with write access", () => {
  const writable = renderOpenQuestionAction(true);
  assert.doesNotMatch(writable, /data-slot="(?:badge|card)"/);
  assert.match(writable, /<div aria-label="Period" [^>]*role="group">.*?Period<.*?Which review period applies\?/);
  assert.match(writable, /aria-label="Which review period applies\?"[^>]*role="radiogroup"/);
  assert.equal((writable.match(/type="radio"/g) ?? []).length, 2);
  assert.match(writable, /aria-label="3 days Short review"/);
  assert.match(writable, /aria-label="14 days"/);
  assert.match(writable, /<input[^>]*aria-label="Free answer: Period"[^>]*placeholder="Other answer \.\.\."/);
  assert.match(writable, /<button[^>]*disabled=""[^>]*>Submit<\/button>/);
  const readonly = renderOpenQuestionAction(false);
  assert.match(readonly, /Which review period applies\?/);
  assert.match(readonly, /View only/);
  assert.match(readonly, /<li>.*?3 days.*?Short review.*?<\/li><li>.*?14 days.*?<\/li>/);
  assert.doesNotMatch(readonly, /data-question="option"|Other answer|<button|<input/);
  assert.match(renderQuestionPanel(false), /<textarea[^>]*disabled=""/);
});

test("the ask view shows several questions together, the asker the chat names, and a payload it cannot read as an error", () => {
  const several = { questions: [
    { question: "Which review period applies?", header: "Period", options: [{ label: "3 days", description: "" }, { label: "14 days", description: "" }], multiSelect: false },
    { question: "Which checks run first?", header: "Checks", options: [{ label: "lint", description: "" }, { label: "tests", description: "" }], multiSelect: true },
  ] };
  const html = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several }, "reviewer: Which review period applies?\nWhich checks run first?");
  assert.equal((html.match(/role="tab"/g) ?? []).length, 2);
  assert.equal((html.match(/role="tabpanel"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /data-slot="card"/);
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
  assert.match(html, /<span class="[^"]*">reviewer<\/span>/);
  assert.equal((html.match(/placeholder="Other answer \.\.\."/g) ?? []).length, 2);
  assert.match(html, />Next<\/button>/);
  const answered = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several, status: "approved",
    result: { answers: [{ selected: ["14 days"] }, { text: "only lint" }] } }, "Which review period applies?\nWhich checks run first?");
  assert.deepEqual([...answered.matchAll(/data-question="answered"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)</g)].map((match) => match[1]), ["14 days", "only lint"]);
  assert.doesNotMatch(answered, /data-slot="card"|<button|<input/);
  const multiple = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several, status: "approved",
    result: { answers: [{ selected: ["3 days"] }, { selected: ["lint", "tests"] }] } }, "reviewer");
  assert.match(multiple, /data-question="answered"><svg[^>]*text-success.*?<\/svg>lint, tests</);
  const withdrawn = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several, status: "dismissed", result: { withdrawn: true } }, "x");
  assert.equal((withdrawn.match(/data-question="closed"/g) ?? []).length, 2);
  assert.match(withdrawn, /data-question="closed"[^>]*><svg.*?<\/svg>Withdrawn without an answer\.</);
  const superseded = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several, status: "dismissed", result: { supersededBy: "input-1" } }, "x");
  assert.match(superseded, /data-question="closed"[^>]*><svg.*?<\/svg>Not answered: the user sent a new message instead\.</);
  const dismissed = renderOpenQuestionAction(true, { actionId: "several", owner: "ragents.ask", payload: several, status: "dismissed", result: null }, "x");
  assert.match(dismissed, /data-question="closed"[^>]*><svg.*?<\/svg>Dismissed by the user without an answer\.</);
  const former = renderOpenQuestionAction(true, { actionId: "former", owner: "ragents.ask", payload: { question: "Which?", options: ["A", "B"], multi: false } }, "Which?");
  assert.match(former, /role="alert"[\s\S]*The questions of ragents\.ask are invalid: payload has unknown field question/);
  assert.doesNotMatch(former, /<button|<input/);
});

test("an answered question stays in the chat transcript as a receipt without controls", () => {
  const answered = renderQuestionPanel(true, "approved");
  assert.match(answered, /data-quassel-transcript[\s\S]*Which review period applies\?[\s\S]*data-question="answered"[^>]*>.*14 days[\s\S]*data-chat="composer"/);
  assert.doesNotMatch(answered, /data-chat="(?:actions|bar)"/);
  assert.doesNotMatch(answered, /data-question="option"|or answer freely|waiting for input/);
});

test("a stopped actor's chat shows the reason and the restart instead of a composer, and humans do not receive the actor composer", () => {
  const stopped: RunActor = { ...worker, lifecycle: { kind: "stopped", stoppedAt: "now", reason: "Stopped by mistake" } };
  const html = renderToStaticMarkup(createElement(ActorChatControls, { actor: stopped, view, presentation: "panel" }));
  assert.doesNotMatch(html, /textarea|Attach files/);
  assert.match(html, new RegExp(`@${worker.handle} stopped:</span> Stopped by mistake`));
  assert.match(html, />Restart</);
  const reader = createAccessContext({ enabled: true, user: { id: "reader", label: "Reader", rights: ["runs.read", "runs.inspect"] } });
  const readOnly = renderToStaticMarkup(createElement(AccessContext.Provider, { value: { ...reader, logout: async () => {} } },
    createElement(ActorChatControls, { actor: stopped, view, presentation: "panel" })));
  assert.match(readOnly, /Stopped by mistake/);
  assert.doesNotMatch(readOnly, /Restart</);
  const human = renderToStaticMarkup(createElement(ActorChatControls, { actor: view.actors[0], view }));
  assert.doesNotMatch(human, /textarea|Attach files/);
  const hidden = renderToStaticMarkup(createElement(ActorChatControls, { actor: worker, view, composerVisible: false }));
  assert.doesNotMatch(hidden, /textarea|Attach files/);
});

test("script actor controls explain program operation without offering a chat composer", () => {
  const script = actor("program", "word-game", "script");
  const scriptView = { ...view, actors: [...view.actors, script] };
  for (const presentation of ["surface", "inspector"] as const) {
    const html = renderToStaticMarkup(createElement(ActorChatControls, { actor: script, view: scriptView, presentation }));
    assert.doesNotMatch(html, /textarea|Attach files/);
    assert.match(html, /TypeScript/);
    assert.match(html, /mini-app/);
  }
  const llm = chatSnapshotOf(session(), "@reviewer");
  assert.notEqual(llm.readOnly, true);
  assert.equal(llm.error, undefined);
});

test("actor traces remain with their actor after primary switches to a script", () => {
  const script = actor("list-script", "notelist", "script");
  const changedView = { ...view, primaryActorId: script.id, actors: [...view.actors, script] };
  const conversation: Message[] = [
    { key: "thought", role: "thinking", sender: primary.id, text: "I am checking the participants", closed: true },
    { key: "call", role: "tool", sender: primary.id, text: "actor_list", closed: true,
      tool: { id: "call-1", name: "actor_list", arguments: "{}", result: "coordinator, notelist" } },
    { key: "reply", role: "assistant", sender: primary.id, text: "Done", closed: true },
  ];
  const scriptMessages: Message[] = [{ key: "script-reply", role: "assistant", text: "List ready" }];
  const context = session({ runView: changedView, messages: scriptMessages, actorConversations: { [primary.id]: conversation } });
  const snapshot = chatSnapshotOf(context, "@coordinator");
  assert.deepEqual(snapshot.messages.map((message) => message.role), ["thinking", "tool", "assistant"]);
  assert.equal(snapshot.messages[1].tool?.result, "coordinator, notelist");
  assert.equal(snapshot.messages[2].sender, primary.id);
  assert.equal(chatSnapshotOf(context, "primary").messages[0].text, "List ready");
  for (const target of ["primary", "@notelist"]) {
    const program = chatSnapshotOf(context, target);
    assert.equal(program.messages[0].text, "List ready");
    assert.equal(program.readOnly, true);
    assert.match(program.error ?? "", /TypeScript/);
  }
  const markup = renderToStaticMarkup(createElement(ChatMessages, { messages: snapshot.messages, detailMode: "compact" }));
  assert.match(markup, /data-kind="thinking"/);
  assert.match(markup, /actor_list/);
  assert.doesNotMatch(markup, /List ready/);
});

test("bound mini-app chats retain script history without a composer and keep LLM chat writable", () => {
  const script = actor("program", "word-game", "script");
  const context = session({ runView: { ...view, primaryActorId: script.id, actors: [...view.actors, script] },
    messages: [{ key: "program-output", role: "assistant", text: "Game finished" }],
  });
  const appGlobal = globalThis as typeof globalThis & { __ragentsAppContext?: { chat: ChatConnection } };
  const previous = appGlobal.__ragentsAppContext;
  try {
    appGlobal.__ragentsAppContext = { chat: {
      read: (target) => chatSnapshotOf(context, target), subscribe: () => () => {}, send: async () => {},
    } };
    const program = renderToStaticMarkup(createElement(AppChat, { actor: "primary", showInput: true }));
    assert.match(program, /Game finished/);
    assert.match(program, /TypeScript/);
    assert.doesNotMatch(program, /textarea|Attach files/);
    const llm = renderToStaticMarkup(createElement(AppChat, { actor: "@reviewer" }));
    assert.match(llm, /textarea/);
    assert.match(llm, /Attach files/);
  } finally {
    if (previous === undefined) delete appGlobal.__ragentsAppContext;
    else appGlobal.__ragentsAppContext = previous;
  }
});

test("actor-bound mini-app inputs show the run suggestions and restore their placeholder when cleared", (context) => {
  const appGlobal = globalThis as typeof globalThis & { __ragentsAppContext?: { chat: ChatConnection } };
  const previous = appGlobal.__ragentsAppContext;
  context.after(() => {
    if (previous === undefined) delete appGlobal.__ragentsAppContext;
    else appGlobal.__ragentsAppContext = previous;
  });
  let current = session({ running: false });
  appGlobal.__ragentsAppContext = { chat: {
    read: (target) => chatSnapshotOf(current, target), subscribe: () => () => {}, send: async () => {},
  } };
  const render = (actor: string) => renderToStaticMarkup(createElement(AppChat, { actor, placeholder: "Write a reply" }));
  assert.equal("suggestions" in chatSnapshotOf(current, "primary"), false);
  assert.match(render("primary"), /placeholder="Write a reply"/);
  current = session({ running: false, suggestions: ["Compare the options.", "Explain the first option."] });
  for (const actor of ["primary", "@reviewer"]) {
    const markup = render(actor);
    assert.match(markup, /placeholder="Compare the options\."/);
    assert.doesNotMatch(markup, /Explain the first option/);
  }
  current = session({ running: false, suggestions: [] });
  assert.match(render("@reviewer"), /placeholder="Write a reply"/);
});


test("actor chats render show_document through the registered document presenter", () => {
  const message: Message = {
    key: "document-call", role: "tool", text: "show_document", closed: true,
    tool: { id: "document-call", name: "show_document", arguments: JSON.stringify({ title: "Review report", content: "Line one\nLine two", format: "markdown" }), result: "Shown to the user." },
  };
  const current = session({ messages: [message] });
  const navigation: SessionNavigation = { activeTabId: "documents", openTab: () => {}, revealEntity: () => false, selectionFor: () => "document-call" };
  const registry = new PluginRegistry({
    brand: { title: "Test" }, product: { id: "test", title: "Test" }, startEntries: [],
    plugins: [{ id: "documents", toolPresenters: [{ toolName: "show_document", Inline: (props) => {
      assert.equal(props.session, current);
      assert.equal(props.navigation, navigation);
      const document = documentsFrom([{ ...message, tool: props.tool }])[0];
      return createElement(DocumentToolCall, { document, active: true, status: "ready", onOpen: () => {} });
    } }] }],
  });
  for (const actor of [primary, worker]) for (const presentation of ["surface", "inspector"] as const) {
    const html = renderToStaticMarkup(createElement(ChatStepsProvider, {
      policy: { ...defaultChatDisplayPolicy, modes: { primary: "chips", agents: "chips" }, selectable: false },
    }, createElement(PluginSessionProviders, { registry, session: current, navigation },
      createElement(ActorChat, { actor, view, presentation, primaryMessages: [message], conversation: [message], onNavigate: () => {} }))));
    assert.match(html, /aria-pressed="true"/);
    assert.match(html, /Review report/);
    assert.match(html, /Markdown, 2 lines/);
    assert.match(html, /Opened/);
  }
});


test("document navigation includes worker histories without duplicating the primary conversation", () => {
  const documentMessage = (id: string, title: string, source: object): Message => ({
    key: id, role: "tool", text: "show_document", tool: { id, name: "show_document", arguments: JSON.stringify({ title, ...source }) },
  });
  const main = documentMessage("main-document", "Main report", { content: "Report" });
  const completed = { ...main, tool: { ...main.tool!, result: "Shown to the user." } };
  const worker = documentMessage("worker-document", "Review", { content: "Checked" });
  const file = documentMessage("worker-file", "File", { file_path: "@documents/result.md" });
  const messages = documentMessagesFrom([completed], { primary: [main], worker: [worker, file, { key: "answer", role: "assistant", text: "Done" }] });
  assert.deepEqual(messages.map((message) => message.tool?.id), ["main-document", "worker-document", "worker-file"]);
  assert.equal(messages[0], completed);
  assert.deepEqual(documentsFrom(messages).map((document) => document.title), ["Main report", "Review"]);
  assert.equal(JSON.parse(messages[2].tool!.arguments).file_path, "@documents/result.md");
});


test("chat targets resolve handles like the engine: any case and composition", () => {
  assert.equal(resolveChatActor(session(), "@Reviewer").actor.id, worker.id);
  const reviewerNfd = { ...worker, handle: "prüfer" };
  const reviewer = session({ runView: { ...view, actors: [primary, reviewerNfd] } });
  assert.equal(resolveChatActor(reviewer, "@Prüfer").actor.id, worker.id);
});
