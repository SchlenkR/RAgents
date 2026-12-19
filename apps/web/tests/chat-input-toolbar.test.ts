import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatInputToolbar } from "@schlenkr/quassel";
import { ComposerToolbar } from "../src/chat/ComposerNotice";
import { QuasselHost } from "@ragents/ui/chat/QuasselHost.tsx";
import { ModelControl } from "../src/product/ModelControl";

test("model and reasoning warnings include visible text", () => {
  const model = "a-model-with-a-long-name";
  for (const error of [undefined, "The change failed. Choose an available model."]) {
    const toolbarRight = createElement(ModelControl, {
      option: {
        id: "ragents.model", owner: "ragents.product", value: { model, thinking: "high" }, selectable: true, locked: false, chosen: true,
        presentation: { kind: "model", provider: "provider", options: ["other"], thinkingOptions: ["low", "high"] },
      },
      disabled: false, error, machines: "all", setValue: async () => undefined,
    });
    const html = renderToStaticMarkup(createElement(QuasselHost, { children: createElement(ComposerToolbar, { onSend: () => {}, toolbarRight }) }));
    assert.match(html, /aria-label="Model" aria-description="provider\/a-model-with-a-long-name"/);
    assert.match(html, /aria-label="Reasoning" aria-description="high"/);
    assert.match(html, /role="alert"[^>]*>The (change failed|selected model)/);
    assert.ok(html.includes(error ?? "The selected model or reasoning level is unavailable."));
    assert.doesNotMatch(html, /\stitle=|tooltip/);
  }
});

test("the default composer keeps its attachment actions and three-line input", () => {
  const html = renderToStaticMarkup(createElement(ChatInputToolbar, {
    onSend: () => {}, toolbarLeft: "Model choice", toolbarRight: "Extra action",
  }));
  assert.match(html, /<textarea[^>]*rows="3"/);
  assert.match(html, /<button[^>]*aria-label="Attach files"/);
  assert.match(html, /Model choice/);
  assert.match(html, /Extra action/);
  assert.match(html, /data-input="controls"/);
  assert.match(html, /data-layout="card"/);
});

test("the toolbar composer keeps its single-line input separate from dropdown details", () => {
  const html = renderToStaticMarkup(createElement(ChatInputToolbar, {
    layout: "toolbar", onSend: () => {}, rows: 5, maxRows: 8,
    inputAriaControls: "global-conversation",
    toolbarLeft: "Model choice", toolbarRight: "Extra action",
  }));
  assert.match(html, /data-layout="toolbar"/);
  assert.match(html, /<textarea[^>]*aria-controls="global-conversation"[^>]*rows="1"/);
  assert.match(html, /aria-label="Send"/);
  assert.doesNotMatch(html, /<button[^>]*aria-label="Attach files"/);
  assert.doesNotMatch(html, /Model choice|Extra action|data-input="controls"/);
  assert.equal((html.match(/<textarea/g) ?? []).length, 1);
});

test("disconnected toolbar chats permit drafting while preserving the stop action", () => {
  const html = renderToStaticMarkup(createElement(ChatInputToolbar, {
    layout: "toolbar", onSend: () => {}, onStop: () => {}, running: true, sendDisabled: true,
  }));
  assert.doesNotMatch(html.match(/<textarea[^>]*>/)?.[0] ?? "", /disabled/);
  assert.match(html, /aria-label="Stop work"/);
  const readOnly = renderToStaticMarkup(createElement(ChatInputToolbar, {
    layout: "toolbar", onSend: () => {}, disabled: true,
  }));
  assert.match(readOnly, /<textarea[^>]*readOnly=""/);
  assert.doesNotMatch(readOnly.match(/<textarea[^>]*>/)?.[0] ?? "", /disabled/);
});

test("the run chat talks to its active primary and shows a stopped primary with its reason", async () => {
  const { primaryChatState } = await import("../src/chat/chat-target");
  const running = { kind: "running", turnId: "t", inputId: "i", startedAt: "now" };
  const idle = { kind: "idle", since: "now" };
  const view = (coordinator: unknown, worker: unknown, primary: { primaryActorId: string | null; stoppedPrimaryActorId?: string | null } = { primaryActorId: "coordinator" }) => ({
    id: "run", ownerId: "owner", ...primary, inputs: [], turns: [], subscriptions: [], pluginStates: [], actions: [], artifacts: [],
    actors: [
      { id: "owner", kind: "human", handle: "owner" },
      { id: "coordinator", kind: "agent", handle: "coordinator", lifecycle: coordinator },
      { id: "worker", kind: "agent", handle: "worker", lifecycle: worker },
    ],
  });
  assert.deepEqual(primaryChatState(view(running, idle), "run"), { kind: "active" });
  assert.deepEqual(primaryChatState(view(idle, running), "run"), { kind: "active" });
  const stopped = { kind: "stopped", stoppedAt: "now", reason: "Stopped by mistake" };
  const state = primaryChatState(view(stopped, running, { primaryActorId: null, stoppedPrimaryActorId: "coordinator" }), "run");
  assert.equal(state.kind === "stopped" ? state.actor.lifecycle : undefined, stopped);
  assert.deepEqual(primaryChatState(view(idle, idle, { primaryActorId: null }), "run"), { kind: "none" });
  assert.deepEqual(primaryChatState(view(running, idle), "other"), { kind: "none" });
  assert.deepEqual(primaryChatState(undefined, "run"), { kind: "none" });
});
