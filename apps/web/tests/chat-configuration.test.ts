import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessages, useQuasselComponents, type Message } from "@schlenkr/quassel";
import { chatTimestampOptions, QuasselHost, stepPopoverParts } from "@ragents/ui/chat/QuasselHost.tsx";
import { applyEvents, renderSystemIcon } from "../src/chat/system-lines";

const messages: Message[] = [
  { key: "question", role: "user", text: "My question", sender: "owner", at: "2026-09-22T14:05:00Z" },
  { key: "answer", role: "assistant", text: "My answer", sender: "helper", at: "2026-09-22T14:06:00Z", closed: true },
];

const render = (options: Partial<ComponentProps<typeof ChatMessages>> = {}) =>
  renderToStaticMarkup(createElement(ChatMessages, { messages, ...options }));
const timestamps = (html: string) => [...html.matchAll(/<time\b[^>]*>(.*?)<\/time>/g)].map((match) => match[1]);
const buttons = (html: string, label: string) => [...html.matchAll(/<button\b[^>]*>/g)].filter((match) => match[0].includes(`aria-label="${label}"`));

test("step popovers transfer the icon, title and close action to the host and keep one scroll area", () => {
  function Step() {
    const { Button } = useQuasselComponents();
    const onClose = () => {};
    const parts = stepPopoverParts([
      createElement("div", null, createElement("svg"), "Tool call", createElement(Button, { "aria-label": "Close step", onClick: onClose })),
      createElement("div", null, "Result"),
    ]);
    assert.equal(parts.onCloseClick, onClose);
    assert.equal(parts.closeLabel, "Close step");
    assert.match(renderToStaticMarkup(parts.heading), /<svg.*Tool call/);
    return parts.children;
  }
  const html = renderToStaticMarkup(createElement(QuasselHost, { children: createElement(Step) }));
  assert.match(html, /overflow-auto.*>Result</);
  assert.doesNotMatch(html, /Tool call|<button/);
  assert.deepEqual(stepPopoverParts("Details"), { children: "Details" });
});

test("timestamp choices apply to both layouts and show the newest prompt and answer times below", () => {
  for (const layout of ["regular", "compact"] as const) {
    const defaults = chatTimestampOptions(layout);
    assert.deepEqual(defaults, { position: "below", locale: navigator.language, showDaySeparators: true, align: "end", gap: 4, indent: 0 });
    const timestampOptions = chatTimestampOptions(layout, { timestampAlign: "left", timestampGap: "2", timestampIndent: "12" });
    const html = render({ showTimestamps: true, timestampOptions });
    assert.match(html, /--qsl-timestamp-indent:12px/);
    assert.match(html, /--qsl-timestamp-gap:2px/);
    assert.equal(html.match(/data-timestamp="pinned"/g)?.length, 2);
    assert.doesNotMatch(html, /data-timestamp="hover"/);
  }
});

test("system symbols and errors follow event fields even for identical text", () => {
  const events = applyEvents([], [
    { kind: "system", text: "Notice", systemKind: "stopped" },
    { kind: "system", text: "Notice", systemKind: "continued" },
    { kind: "system", text: "Notice", systemKind: "trigger" },
    { kind: "system", text: "Notice", tone: "error" },
    { kind: "system", text: "Notice" },
  ]);
  const html = render({ messages: events, renderSystemIcon });
  assert.match(html, /lucide-square.*lucide-play.*lucide-zap/);
  assert.deepEqual([...html.matchAll(/data-tone="([^"]+)"/g)].map((match) => match[1]), ["neutral", "neutral", "neutral", "error", "neutral"]);
});

test("default chat appearance keeps timestamps hidden and copies user messages and answers, answers also with formatting", () => {
  const html = render();
  assert.deepEqual(timestamps(html), []);
  assert.equal(buttons(html, "Copy as Markdown").length, 2);
  assert.equal(buttons(html, "Copy with formatting").length, 1);
  assert.doesNotMatch(html, /data-chat="day-separator"|data-chat="sender"/);
  assert.match(html, /data-message="user"/);
  assert.match(html, /data-background-width="content"/);
  assert.doesNotMatch(html, /data-chat="bubble-background"/);
  assert.match(html, /data-message="answer"/);
});

test("user backgrounds fill the row only when explicitly requested", () => {
  const html = render({ bubbleOptions: { userBackgroundFullWidth: true } });
  assert.match(html, /data-background-width="full"/);
  assert.match(html, /data-chat="bubble-background"/);
});

test("timestamp formatting respects the requested locale and time zone", () => {
  const options = { showTimestamps: true, timestampOptions: { locale: "de-DE", timeZone: "UTC" } };
  assert.deepEqual(timestamps(render(options)), ["14:05", "14:06"]);
  assert.deepEqual(timestamps(render({ ...options, timestampOptions: { ...options.timestampOptions, timeZone: "Europe/Berlin" } })), ["16:05", "16:06"]);
  const dates = timestamps(render({ ...options, timestampOptions: { ...options.timestampOptions, format: "date-time" } }));
  assert.equal(dates.length, 2);
  assert.match(dates[0], /22\.09\.2026.*14:05/);
});

test("relative timestamps use the configured language", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-22T14:10:00Z") });
  const html = render({ showTimestamps: true, timestampOptions: { format: "relative", locale: "de-DE", timeZone: "UTC" } });
  assert.deepEqual(timestamps(html), ["vor 5 Minuten", "vor 4 Minuten"]);
});

test("missing and invalid timestamps do not render invalid dates or create day separators", () => {
  const html = render({
    messages: [
      { key: "missing", role: "user", text: "Without time" },
      { key: "invalid", role: "assistant", text: "Invalid time", at: "not-a-date", closed: true },
    ],
    showTimestamps: true,
    timestampOptions: { format: "date-time", locale: "de-DE", timeZone: "UTC", showDaySeparators: true },
  });
  assert.ok(timestamps(html).every((value) => value === ""));
  assert.doesNotMatch(html, /Invalid Date|NaN|not-a-date|data-chat="day-separator"/);
  assert.match(html, /Without time/);
  assert.match(html, /Invalid time/);
});

test("day separators follow calendar days in the configured time zone", () => {
  const datedMessages: Message[] = [
    { key: "first", role: "user", text: "First day", at: "2026-09-22T21:50:00Z" },
    { key: "second", role: "assistant", text: "Second day", at: "2026-09-22T22:10:00Z", closed: true },
    { key: "third", role: "assistant", text: "Still the same day", at: "2026-09-22T22:20:00Z", closed: true },
  ];
  const renderDays = (timeZone: string) => render({ messages: datedMessages, timestampOptions: { locale: "de-DE", timeZone, showDaySeparators: true } });
  assert.equal((renderDays("UTC").match(/data-chat="day-separator"/g) ?? []).length, 1);
  assert.equal((renderDays("Europe/Berlin").match(/data-chat="day-separator"/g) ?? []).length, 2);
  assert.deepEqual(timestamps(renderDays("Europe/Berlin")), []);
});

test("grouped steps split at calendar boundaries when day separators are enabled", () => {
  const html = render({
    messages: [
      { key: "first-step", role: "thinking", text: "First thought", at: "2026-09-22T23:59:00Z", closed: true },
      { key: "second-step", role: "thinking", text: "Second thought", at: "2026-09-23T00:01:00Z", closed: true },
    ],
    detailMode: "grouped",
    timestampOptions: { timeZone: "UTC", showDaySeparators: true },
  });
  assert.equal((html.match(/data-chat="day-separator"/g) ?? []).length, 2);
  assert.equal((html.match(/data-step="group"/g) ?? []).length, 2);
});

test("message copy controls can be disabled, enabled for all text, or selected per message", () => {
  assert.equal(buttons(render({ messageActions: { copy: false } }), "Copy as Markdown").length, 0);
  assert.equal(buttons(render({ messageActions: { copy: false } }), "Copy with formatting").length, 0);
  assert.equal(buttons(render({ messageActions: { copy: true } }), "Copy as Markdown").length, 2);
  assert.equal(buttons(render({ messageActions: { copy: (message) => message.role === "assistant" } }), "Copy as Markdown").length, 1);
  assert.equal(buttons(render({ messageActions: { copyFormatted: false } }), "Copy with formatting").length, 0);
});

test("edit and retry actions only appear when supplied by the host", () => {
  assert.equal(buttons(render(), "Edit message").length, 0);
  assert.equal(buttons(render(), "Request answer again").length, 0);
  const html = render({ messageActions: { edit: () => {}, retry: () => {} } });
  assert.equal(buttons(html, "Edit message").length, 1);
  assert.equal(buttons(html, "Request answer again").length, 1);
});

test("custom actions preserve host labels and disabled state", () => {
  const html = render({ messageActions: { custom: (message) => message.role === "assistant" ? [
    { id: "save", label: "File answer", disabled: true, onClick: () => {} },
  ] : [] } });
  const customButtons = buttons(html, "File answer");
  assert.equal(customButtons.length, 1);
  assert.match(customButtons[0][0], /disabled=""/);
});

test("plain appearance suppresses explicit bubbles while preserving message content", () => {
  const html = render({
    messages: messages.map((message) => ({ ...message, bubble: { color: "#123456", side: "end", label: "Explicit name" } })),
    bubbleOptions: { variant: "plain" },
  });
  assert.doesNotMatch(html, /data-message="bubble"|data-message="user"|background:#123456/);
  assert.match(html, /My question/);
  assert.match(html, /My answer/);
});

test("bubble options expose alignment, width and resolved sender labels", () => {
  const html = render({ bubbleOptions: {
    variant: "bubbles", maxWidth: "72%", userSide: "start", assistantSide: "end", showSender: true,
    senderLabel: (message) => message.sender === "owner" ? "Alice" : "Helper",
  } });
  assert.match(html, /data-side="start"/);
  assert.match(html, /data-side="end"/);
  assert.match(html, /72%/);
  assert.equal((html.match(/data-chat="sender"/g) ?? []).length, 2);
  assert.match(html, /Alice/);
  assert.match(html, /Helper/);
});

test("chat spacing keeps numeric gaps in pixels and CSS lengths unchanged", () => {
  const html = render({ appearance: { messageGap: 24, denseMessageGap: "0.75rem" } });
  assert.doesNotMatch(html, /--qsl-chat-font-size|--qsl-chat-line-height/);
  assert.match(html, /--qsl-chat-message-gap:24px/);
  assert.match(html, /--qsl-chat-dense-message-gap:0.75rem/);
});

test("code block settings leave inline code alone and offer optional block copying", () => {
  const codeMessages: Message[] = [{ key: "code", role: "assistant", text: "Inline `value`\n\n```ts\nconst value = 42;\n```", closed: true }];
  const plain = render({ messages: codeMessages });
  assert.equal(buttons(plain, "Copy code").length, 0);
  const html = render({ messages: codeMessages, codeBlockOptions: { wrap: true, maxHeight: 120, showCopyButton: true } });
  assert.equal(buttons(html, "Copy code").length, 1);
  assert.equal((html.match(/data-chat="code-block"/g) ?? []).length, 1);
  assert.match(html, /max-height:120px/);
  assert.match(html, /white-space:pre-wrap|whitespace-pre-wrap/);
  assert.match(html, /<code[^>]*>value<\/code>/);
});
