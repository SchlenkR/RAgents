import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PopupHeader } from "@ragents/ui/ui/popup-header.tsx";
import { SettingRow } from "@ragents/ui/ui/setting-row.tsx";

test("the popup header keeps an action and a named close control beside the title", () => {
  const html = renderToStaticMarkup(createElement(PopupHeader, {
    heading: "Notes", headerActions: createElement("button", null, "Refresh"),
    closeLabel: "Close notes", renderClose: (button: ReactElement) => button,
  }));
  assert.match(html, /data-slot="popup-header".*>Notes<.*>Refresh<.*aria-label="Close notes"/);
  assert.equal(html.match(/<button\b/g)?.length, 2);
  assert.doesNotMatch(html, / title=/);
});

test("each setting keeps its description and controls together when the columns stack", () => {
  const rows = ["Chat", "Review"].map((label) => createElement(SettingRow, {
    label, key: label, description: `Use for ${label}`, children: createElement("select", { "aria-label": `Model for ${label}` }),
  }));
  const html = renderToStaticMarkup(createElement("div", { className: "entry-list" }, rows));
  const entries = html.split('data-slot="setting-row"').slice(1);
  assert.equal(entries.length, 2);
  assert.match(entries[0]!, />Chat<.*>Use for Chat<.*aria-label="Model for Chat"/);
  assert.doesNotMatch(entries[0]!, /Review/);
  assert.match(entries[1]!, />Review<.*>Use for Review<.*aria-label="Model for Review"/);
});
