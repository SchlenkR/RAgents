import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccessBadge, AccessControl, accessExplanation, accessPresentationFrom } from "../../../plugins/ragents.workspace/web/AccessOption.tsx";
import { webPlugin } from "../../../plugins/ragents.workspace/web/index.tsx";
import { WORKSPACE_ACCESS_OPTION_ID } from "../../../plugins/ragents.workspace/contract.ts";
import type { StartOptionState } from "../../server/src/plugin-support/start-options-contract.ts";
import type { SessionContext } from "../src/PluginRegistry.tsx";

const option = (value: unknown, machine: "server" | "workstation", reason: string | null = null): StartOptionState => ({
  id: WORKSPACE_ACCESS_OPTION_ID,
  owner: "ragents.workspace",
  value,
  presentation: { kind: "workspace-access", machine, commandIsolation: "isolated", fullAccessDisabledReason: reason },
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
  assert.deepEqual(accessPresentationFrom(option("isolated", "server").presentation), { machine: "server", commandIsolation: "isolated", fullAccessDisabledReason: null });
  for (const value of [null, {}, { kind: "workspace-access", machine: "server" }, { kind: "workspace-access", machine: "unknown", fullAccessDisabledReason: null }, { kind: "workspace-access", machine: "server", commandIsolation: "isolated", fullAccessDisabledReason: false }]) {
    assert.throws(() => accessPresentationFrom(value), /does not provide an access presentation/);
  }
});

test("access details explain the actual file, environment and process boundaries on each machine", () => {
  assert.match(accessExplanation("isolated", "server"), /Reads follow.*writes stay.*process sandbox.*safe allowlist/);
  for (const isolation of ["isolated", "unsupported", "unknown"] as const) {
    const explanation = accessExplanation("isolated", "workstation", isolation);
    assert.match(explanation, /Secrets are removed/);
    assert.match(explanation, isolation === "isolated" ? /Commands are isolated by the workstation OS sandbox/
      : isolation === "unsupported" ? /Commands are not isolated on this machine/ : /unknown until the workstation reconnects/);
  }
  assert.match(accessExplanation("full", "server"), /every path.*without the process sandbox.*safe allowlist/);
  assert.match(accessExplanation("full", "workstation"), /every path.*including secrets.*Local confirmation/);
  for (const level of ["isolated", "full"] as const) {
    const markup = renderToStaticMarkup(createElement(AccessBadge, { option: option(level, "workstation"), session: {} as SessionContext }));
    assert.match(markup, new RegExp(`data-access-level="${level}"`));
    assert.ok(markup.includes(level === "full" ? "Full access" : "Isolated"));
    assert.ok(markup.includes(accessExplanation(level, "workstation", "isolated").replaceAll("'", "&#x27;")));
    assert.doesNotMatch(markup, /\stitle=/);
  }
});

const renderControl = (state: StartOptionState, error?: string) => renderToStaticMarkup(createElement(AccessControl, {
  option: state, disabled: false, error, machines: "all", setValue: async () => undefined,
}));

test("the composer omits forced isolation and access restrictions including reasons from older servers", () => {
  for (const reason of [
    "The server requires isolated access.",
    "The server requires isolated access (PROCESS_SANDBOX=on).",
    "Full access on the server requires administrator permissions.",
    "Only the run's owner may change its access.",
  ]) {
    assert.equal(renderControl(option("isolated", "server", reason)), "");
    const full = renderControl(option("full", "server", reason));
    assert.match(full, /aria-label="Run access"/);
    assert.doesNotMatch(full, /disabled=""|PROCESS_SANDBOX/);
    assert.ok(!full.includes(reason));
  }
  assert.equal(renderControl({ ...option("isolated", "server"), selectable: false }), "");
});

test("available access choices stay compact on a failed change or invalid presentation", () => {
  const markup = renderControl(option("isolated", "server"), "The access change failed.");
  assert.match(markup, /aria-label="Run access"/);
  assert.match(markup, /role="alert"[^>]+aria-label="The access change failed\."/);
  assert.doesNotMatch(markup, />The access change failed|\stitle=/);
  const invalid = renderControl(option(true, "server"));
  assert.match(invalid, /aria-label="Run access is unavailable\."/);
  assert.doesNotMatch(invalid, /aria-label="Run access"/);
});

test("workstation command isolation limits use a tooltip with an accessible label", () => {
  for (const commandIsolation of ["unsupported", "unknown"] as const) {
    const markup = renderControl({
      ...option("isolated", "workstation"),
      presentation: { kind: "workspace-access", machine: "workstation", commandIsolation, fullAccessDisabledReason: null },
    });
    assert.match(markup, commandIsolation === "unsupported" ? /aria-label="Commands are not isolated on this machine/ : /aria-label="Command isolation is unknown until the workstation reconnects/);
    assert.match(markup, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(markup, />Command|\stitle=/);
  }
});
