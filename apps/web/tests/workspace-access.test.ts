import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccessBadge, AccessControl, accessExplanation, accessPresentationFrom } from "../../../plugins/ragents.workspace/web/AccessOption.tsx";
import { webPlugin } from "../../../plugins/ragents.workspace/web/index.tsx";
import { WORKSPACE_ACCESS_OPTION_ID } from "../../../plugins/ragents.workspace/contract.ts";
import type { StartOptionState } from "../../server/src/plugin-support/start-options-contract.ts";
import type { SessionContext } from "../src/PluginRegistry.tsx";

const option = (value: unknown, machine: "server" | "workstation", reason: string | null = null, autoAvailable = false): StartOptionState => ({
  id: WORKSPACE_ACCESS_OPTION_ID,
  owner: "ragents.workspace",
  value,
  presentation: { kind: "workspace-access", machine, commandIsolation: "isolated", autoAvailable, unrestrictedDisabledReason: reason },
  selectable: true,
  locked: false,
  chosen: false,
});

test("workspace access lives in the composer and provides the run details badge", () => {
  const access = webPlugin.startOptions?.find((entry) => entry.id === WORKSPACE_ACCESS_OPTION_ID);
  assert.equal(access?.placement, "composer");
  assert.equal(access?.Control, AccessControl);
  assert.equal(access?.Badge, AccessBadge);
});

test("access presentation rejects malformed rights instead of enabling full access", () => {
  assert.deepEqual(accessPresentationFrom(option("strict", "server").presentation), { machine: "server", commandIsolation: "isolated", autoAvailable: false, unrestrictedDisabledReason: null });
  for (const value of [null, {}, { kind: "workspace-access", machine: "server" }, { kind: "workspace-access", machine: "unknown", autoAvailable: false, unrestrictedDisabledReason: null }, { kind: "workspace-access", machine: "server", commandIsolation: "isolated", autoAvailable: false, unrestrictedDisabledReason: false }]) {
    assert.throws(() => accessPresentationFrom(value), /does not provide an access presentation/);
  }
});

test("access details explain the actual file, environment and process boundaries on each machine", () => {
  assert.match(accessExplanation("strict", "server"), /Reads follow.*writes stay.*process sandbox.*safe allowlist/);
  for (const isolation of ["isolated", "unsupported", "unknown"] as const) {
    const explanation = accessExplanation("strict", "workstation", isolation);
    assert.match(explanation, /Secrets are removed/);
    assert.match(explanation, isolation === "isolated" ? /Commands are isolated by the workstation OS sandbox/
      : isolation === "unsupported" ? /Commands are not isolated on this machine/ : /unknown until the workstation reconnects/);
  }
  assert.match(accessExplanation("full", "server"), /every path.*without the process sandbox.*safe allowlist/);
  assert.match(accessExplanation("full", "workstation"), /every path.*including secrets.*Local confirmation/);
  for (const level of ["strict", "full"] as const) {
    const markup = renderToStaticMarkup(createElement(AccessBadge, { option: option(level, "workstation"), session: {} as SessionContext }));
    assert.match(markup, new RegExp(`data-access-level="${level}"`));
    assert.ok(markup.includes(level === "full" ? "Full access" : "Strict"));
    assert.ok(markup.includes(accessExplanation(level, "workstation", "isolated").replaceAll("'", "&#x27;")));
    assert.doesNotMatch(markup, /\stitle=/);
  }
});

const renderControl = (state: StartOptionState, error?: string) => renderToStaticMarkup(createElement(AccessControl, {
  option: state, disabled: false, error, machines: "all", setValue: async () => undefined,
}));

test("the composer omits forced strict access and access restrictions including reasons from older servers", () => {
  for (const reason of [
    "The server requires strict access.",
    "The server requires strict access (PROCESS_SANDBOX=on).",
    "Auto and full access on the server require administrator permissions.",
    "Only the run's owner may change its access.",
  ]) {
    assert.equal(renderControl(option("strict", "server", reason)), "");
    const full = renderControl(option("full", "server", reason));
    assert.match(full, /aria-label="Run access"/);
    assert.doesNotMatch(full, /disabled=""|PROCESS_SANDBOX/);
    assert.ok(!full.includes(reason));
  }
  assert.equal(renderControl({ ...option("strict", "server"), selectable: false }), "");
});

test("auto access shows its own name and limits, and a value stored by an older server counts as strict", () => {
  assert.match(accessExplanation("auto", "workstation"), /check reads each command.*can miss something.*including secrets.*Local confirmation/);
  assert.doesNotMatch(accessExplanation("auto", "server"), /Local confirmation/);
  const auto = renderControl(option("auto", "server", null, true));
  assert.match(auto, /data-access-level="auto"/);
  assert.doesNotMatch(auto, /text-warning/);
  assert.match(renderControl(option("isolated", "server")), /data-access-level="strict"/);
  assert.throws(() => accessPresentationFrom({ kind: "workspace-access", machine: "server", commandIsolation: "isolated", unrestrictedDisabledReason: null }), /does not provide/);
});

test("available access choices stay compact on a failed change or invalid presentation", () => {
  const markup = renderControl(option("strict", "server"), "The access change failed.");
  assert.match(markup, /aria-label="Run access"/);
  assert.match(markup, /role="alert"[^>]+aria-label="The access change failed\."/);
  assert.match(markup, />The access change failed\.<\/span>/);
  const invalid = renderControl(option(true, "server"));
  assert.match(invalid, /aria-label="Run access is unavailable\."/);
  assert.doesNotMatch(invalid, /aria-label="Run access"/);
});

test("workstation command isolation limits are visible and have an accessible label", () => {
  for (const commandIsolation of ["unsupported", "unknown"] as const) {
    const markup = renderControl({
      ...option("strict", "workstation"),
      presentation: { kind: "workspace-access", machine: "workstation", commandIsolation, autoAvailable: false, unrestrictedDisabledReason: null },
    });
    assert.match(markup, commandIsolation === "unsupported" ? /aria-label="Commands are not isolated on this machine/ : /aria-label="Command isolation is unknown until the workstation reconnects/);
    assert.match(markup, /role="status"[^>]*>Command/);
    assert.doesNotMatch(markup, /tooltip|\stitle=/);
  }
});
