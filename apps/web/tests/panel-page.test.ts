import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RunSwitcher, RunSwitcherContent } from "../src/run-panel/RunSwitcher";
import { PanelPage } from "../src/panel/PanelPage";
import { canDeleteRun, matchesRun, RunLine, RunList } from "../src/panel/RunLine";
import { isPanelActionMessage, isPanelStateMessage, type PanelState, type ConnectionView } from "../src/panel/contract";

const render = (state: PanelState) => renderToStaticMarkup(createElement(PanelPage, { state, send: () => {} }));

const connection = (overrides: Partial<ConnectionView> = {}): ConnectionView => ({
  name: "workshop",
  kind: "server",
  address: "http://localhost:4710",
  route: { kind: "server", host: "localhost:4710", localHost: false },
  state: { kind: "connected" },
  runs: [{ id: "run-a", title: "Night bus round", state: "running", pendingActions: 0, updatedAt: Date.now() }],
  entries: [
    { id: "ragents.reference.board", title: "Collection board", description: "A board for ideas", kind: "skill", category: "Mini-apps" },
    { id: "ragents.reference.circle", title: "Discussion circle", description: "Four agents in a circle", kind: "script", category: "Run scripts" },
  ],
  canCreate: true,
  ...overrides,
});

const page = (overrides: Partial<PanelState> = {}): PanelState =>
  ({ theme: "dark", page: "start", connections: [connection()], profileSuggestions: [], ...overrides });

test("home starts beside the view tabs with templates in the menu, above the complete run list", () => {
  const html = render(page());
  assert.doesNotMatch(html, />New run</, "no separate start column");
  assert.match(html, /<h[12][^>]*>Runs<\/h[12]>/);
  assert.match(html, /aria-label="Templates"/);
  assert.ok(html.indexOf('aria-label="New chat"') < html.indexOf('aria-label="Search runs"'), "start sits beside the tabs, above the search");
  assert.match(html, />Night bus round</);
  assert.match(html, /aria-label="running"/);
  assert.match(html, /aria-label="Search runs"/);
  assert.match(html, />Shared by me 0</);
  assert.doesNotMatch(html, /data-cell="route"|data-cell="connection"|>workshop</);
  assert.doesNotMatch(html, /Search templates|Arrange|Customize|Add widget|Resize/);
  assert.equal(render(page({ page: "runs" })), html, "the extension's home and Runs messages use the same view");
});

test("Start and Runs require exactly one server, while server management accepts all configured servers", () => {
  for (const current of ["start", "runs"] as const) {
    for (const connections of [[], [connection(), connection({ name: "second" })]]) {
      assert.throws(() => render(page({ page: current, connections })), /exactly one server/i, `${current} with ${connections.length} servers`);
    }
  }
  assert.match(render(page({ page: "connections", connections: [] })), />No server yet\.</);
  const management = render(page({ page: "connections", connections: [connection(), connection({ name: "second" })] }));
  assert.match(management, />workshop</);
  assert.match(management, />second</);
});

test("New starts with the marked default template, otherwise with New chat", () => {
  const chat = render(page());
  assert.match(chat, /aria-label="New chat"/);
  const standard = render(page({ connections: [connection({ defaultEntry: "ragents.reference.circle" })] }));
  assert.match(standard, /aria-label="Start Discussion circle"/);
  assert.doesNotMatch(standard, /aria-label="New chat"/);
  const none = render(page({ connections: [connection({ state: { kind: "stopped" }, runs: [], canCreate: false })] }));
  assert.doesNotMatch(none, /aria-label="Templates"|New chat/);
});

test("server management retains sign-in, retry, and connect actions with the error cause", () => {
  const failed = render(page({ page: "connections", connections: [connection({ state: { kind: "failed", message: "no checkout" }, runs: [] })] }));
  assert.match(failed, /role="alert"/);
  assert.match(failed, />no checkout</);
  assert.match(failed, />Retry</);
  const login = render(page({ page: "connections", connections: [connection({ state: { kind: "login-required", mode: "password" }, runs: [] })] }));
  assert.match(login, />Sign in</);
  assert.match(login, /aria-label="sign-in required"/);
  const stopped = render(page({ page: "connections", connections: [connection({ state: { kind: "stopped" }, runs: [] })] }));
  assert.match(stopped, />Connect</);
  const start = render(page());
  assert.doesNotMatch(start, /Show error of|Sign-in for|>Retry<|>Connect</);
});

test("a run line names the cause of a locked run with a lock icon and opens nothing", () => {
  const html = render(page({ connections: [connection({ runs: [
    { id: "run-a", title: "Night bus round", state: "idle", pendingActions: 0, updatedAt: Date.now(), locked: "unsupported journal format 6" },
    { id: "run-b", title: "Balcony", state: "idle", pendingActions: 0, updatedAt: Date.now() },
  ] })] }));
  assert.match(html, /aria-label="Locked: unsupported journal format 6"><svg[^>]*lucide-lock/);
  assert.match(html, />Locked: unsupported journal format 6<\/span>/);
  assert.equal(html.match(/aria-description="Locked:/g)?.length, 1, "only the affected run carries the cause");
  assert.match(html, /<button\b(?=[^>]*aria-disabled="true")(?=[^>]*aria-label="Night bus round")[^>]*>/);
});

test("home lists every run, ordered by the latest activity", () => {
  const runs = Array.from({ length: 17 }, (unused, index) => ({
    id: `run-${index}`, title: `Run ${index}`, state: "idle" as const, pendingActions: 0, updatedAt: index,
  }));
  const html = render(page({ connections: [connection({ runs })] }));
  assert.match(html, />Run 0</);
  assert.match(html, />Run 16</);
  assert.ok(html.indexOf('>Run 16<') < html.indexOf('>Run 0<'));
  assert.deepEqual(runs.map((run) => run.id), Array.from({ length: 17 }, (unused, index) => `run-${index}`));
});

test("a default template with a guide is called Set up as in the web app, otherwise Start", () => {
  const entries = [
    { id: "ragents.reference.board", title: "Collection board", description: "A board for ideas", kind: "skill", category: "Mini-apps" },
    { id: "ragents.reference.circle", title: "Discussion circle", description: "Four agents in a circle", kind: "script", category: "Run scripts", guided: true },
  ] as const;
  assert.match(render(page({ connections: [connection({ entries: [...entries], defaultEntry: "ragents.reference.circle" })] })), /aria-label="Set up Discussion circle"/);
  assert.match(render(page({ connections: [connection({ entries: [...entries], defaultEntry: "ragents.reference.board" })] })), /aria-label="Start Collection board"/);
});

test("a broken connection setting is shown by server management", () => {
  const broken = render(page({ page: "connections", connections: [], problem: "ragents.connections must be a list" }));
  assert.match(broken, /role="alert"[^>]*>ragents.connections must be a list</);
});

test("the Runs page lists only the current server's runs and offers search, hiding and selection", () => {
  const html = render(page({
    page: "runs",
    connections: [
      connection({ runs: [
        { id: "run-a", title: "Night bus round", state: "waiting", pendingActions: 2, updatedAt: Date.now() },
        { id: "run-b", title: "Word game", state: "ended", pendingActions: 0, updatedAt: Date.now() - 3 * 86_400_000 },
      ] }),
    ],
  }));
  assert.match(html, /<h[12][^>]*>Runs<\/h[12]>/);
  assert.doesNotMatch(html, /aria-label="Server"|aria-label="Back to home"/);
  assert.match(html, /aria-label="Search runs"/);
  assert.match(html, />Hide ended</);
  assert.match(html, />Select</);
  assert.match(html, /aria-label="Run actions"[^>]*role="group"/);
  assert.ok(html.indexOf('aria-label="Search runs"') < html.indexOf('aria-label="Run actions"'));
  assert.ok(html.indexOf('aria-label="Run actions"') < html.indexOf('aria-label="Runs"'));
  assert.match(html, />Night bus round</);
  assert.match(html, />Word game</);
  assert.match(html, /aria-label="waiting for input \(2\)"/);
  assert.match(html, /<h3[^>]*>Today<\/h3>/);
  assert.match(html, /data-cell="time"[^>]*>\d\d:\d\d</);
  assert.doesNotMatch(html, /All servers|aria-label="Only /, "there is no server filter inside a server page");
  assert.doesNotMatch(html, /selected<|>Select all<|>Select none<|>Cancel</, "bulk actions appear only in selection mode");
  assert.doesNotMatch(html, /data-cell="connection"|Night bus round \(workshop\)/);
});

test("Server has a back to home action and Runs remains a fixed home view", () => {
  const html = render(page({ page: "connections" }));
  assert.match(html, /aria-label="Back to home"[\s\S]*?<h1[^>]*>Servers<\/h1>/);
  assert.equal(html.match(/aria-label="Back to home"/g)?.length, 1);
  assert.doesNotMatch(render(page()), /Back to home/);
});

test("the Servers page lists the rows with their actions, without Start and Stop", () => {
  const html = render(page({
    page: "connections",
    connections: [
      connection({ savedLogin: true }),
      connection({ name: "core", kind: "profile", address: "/x/ragents.config.core.ts", route: { kind: "profile", profile: "core" }, state: { kind: "starting", progress: { kind: "step", detail: "Fetching host 0.1.8 ..." } }, runs: [], entries: [], canCreate: false }),
    ],
  }));
  assert.match(html, /<h1[^>]*>Servers<\/h1>/);
  assert.match(html, /aria-label="Back to home"/);
  assert.match(html, /aria-label="Open setting"[^>]*>.*settings\.json</);
  assert.match(html, /aria-label="Remove workshop"/);
  assert.match(html, /aria-label="http:\/\/localhost:4710"/);
  assert.doesNotMatch(html, /aria-label="\/x\/ragents\.config\.core\.ts"/, "a busy row shows its step instead of the address");
  assert.match(html, />Disconnect</);
  assert.match(html, />Sign out</);
  assert.match(html, /aria-label="Edit"/);
  assert.match(html, />New server</);
  assert.match(html, /aria-label="starting"/);
  assert.match(html, /role="status"[\s\S]*?Fetching host 0\.1\.8 \.\.\./);
  assert.match(html, /role="progressbar"/);
  assert.doesNotMatch(html, />Start</, "the extension starts a local profile itself");
  assert.doesNotMatch(html, />Stop</);
  assert.doesNotMatch(html, /Really remove\?/, "removing asks for confirmation in the dialog");
  assert.doesNotMatch(html, /Server type/, "the dialog appears only after the click");
  const failed = render(page({ page: "connections", connections: [connection({ kind: "profile", address: "/x/ragents.config.core.ts", route: { kind: "profile", profile: "core" }, state: { kind: "failed", message: "install the host first" }, runs: [], entries: [] })] }));
  assert.match(failed, /aria-label="failed"/);
  assert.match(failed, /role="alert"/);
  assert.match(failed, />install the host first</);
  assert.match(failed, />Retry</);
  const empty = render(page({ page: "connections", connections: [] }));
  assert.match(empty, />No server yet.</);
});

test("server rows carry typed progress with real shares and an indeterminate fallback", () => {
  const known = render(page({ page: "connections", connections: [connection({
    name: "acme",
    state: { kind: "starting", progress: { kind: "fetching", version: "0.1.131", downloadedBytes: 46 * 1024 * 1024, totalBytes: 118 * 1024 * 1024 } },
    runs: [],
  })] }));
  assert.match(known, /Fetching host 0\.1\.131, 46 of 118 MB/);
  assert.match(known, /role="progressbar"/);
  assert.match(known, /aria-valuenow="39"/);
  assert.match(known, /width:38\.98/);
  assert.equal(known.match(/animate-spin/g)?.length, 1, "one spinner per row");
  assert.doesNotMatch(known, /role="status"/, "changing numbers are not announced");

  const unknown = render(page({ page: "connections", connections: [connection({
    name: "acme",
    state: { kind: "starting", progress: { kind: "fetching", version: "0.1.131", downloadedBytes: 46 * 1024 * 1024 } },
    runs: [],
  })] }));
  assert.match(unknown, /Fetching host 0\.1\.131, 46 MB/);
  assert.doesNotMatch(unknown, / of 118 MB|aria-valuenow/);
  assert.match(unknown, /animate-progress-sweep motion-reduce:animate-none/);

  const unpacking = render(page({ page: "connections", connections: [connection({
    name: "acme", state: { kind: "starting", progress: { kind: "unpacking", version: "0.1.131" } }, runs: [],
  })] }));
  assert.match(unpacking, /Unpacking host 0\.1\.131/);
  assert.match(unpacking, /role="progressbar"/);
});

test("other local hosts lead with the profile and keep folders visible", () => {
  const html = render(page({ page: "connections", connections: [], otherHosts: [
    { pid: 1, folders: ["/work/acme"], profile: "demo", kind: "cli", version: "0.1.122", runningTurns: 0 },
  ] }));
  assert.match(html, />Other local hosts</);
  assert.match(html, />demo</);
  assert.match(html, /aria-description="\/work\/acme"[^>]*>acme \/ 0\.1\.122</);
  assert.match(html, />cli</);
  assert.match(html, /0 active turns/);
});

test("the Servers page shows status and actions per workstation secret", () => {
  const server = connection({ workstationSecrets: [
    { name: "EXAMPLE_TOKEN", label: "Issue tracker", set: true, url: "https://acme.example/tokens" },
    { name: "REPORT_KEY", label: "Reports", set: false },
  ] });
  const html = render(page({ page: "connections", connections: [server] }));
  assert.match(html, />Issue tracker<.*>set<.*>Reports<.*>missing</);
  assert.match(html, /aria-label="Set Issue tracker"/);
  assert.match(html, /aria-label="Remove Issue tracker"/);
  assert.match(html, /aria-label="Open page for Issue tracker"/);
  assert.match(html, /aria-label="Set Reports"/);
  assert.doesNotMatch(html, /Remove Reports|Open page for Reports|Missing values/);
  for (const action of ["setWorkstationSecret", "removeWorkstationSecret", "openSecretPage"]) {
    const message = { type: "ragents.panel", action, name: "EXAMPLE_TOKEN" };
    assert.equal(isPanelActionMessage(message), false);
    assert.equal(isPanelActionMessage({ ...message, connection: server.name }), true);
  }
});

test("the Servers page offers to set missing local host secrets", () => {
  assert.doesNotMatch(render(page({ page: "connections" })), /Missing values/, "without the field the page stays unchanged");
  assert.doesNotMatch(render(page({ page: "connections", missingSecrets: [] })), /Missing values/, "with nothing open, there is no empty box");
  const one = render(page({ page: "connections", missingSecrets: ["SERVICE_TOKEN"] }));
  assert.match(one, />Missing values</);
  assert.match(one, /ragents\.hostEnvironment/);
  assert.match(one, /local hosts/);
  assert.match(one, /no stored value/);
  assert.match(one, />SERVICE_TOKEN</);
  assert.match(one, /aria-label="Set value for SERVICE_TOKEN"/);
  const two = render(page({ page: "connections", missingSecrets: ["SERVICE_TOKEN", "SERVICE_URL"] }));
  assert.match(two, /aria-label="Set value for SERVICE_TOKEN"/);
  assert.match(two, /aria-label="Set value for SERVICE_URL"/);
  assert.equal(two.match(/>Set value</g)?.length, 2, "one row per missing name");
  assert.doesNotMatch(render(page({ missingSecrets: ["SERVICE_TOKEN"] })), /Missing values/, "home stays as it was");
});

test("a server missing an environment variable explains the case and leads to the value and to a new attempt", () => {
  const missing = { variable: "SERVICE_TOKEN", section: "ragents.example", key: "SERVICE_KEY" };
  const html = render(page({
    page: "connections",
    connections: [connection({ kind: "profile", address: "/x/ragents.config.core.ts", route: { kind: "profile", profile: "core" }, state: { kind: "failed", message: "run-provision.ts ended with code 1" }, runs: [], entries: [], missingEnvironment: missing })],
  }));
  assert.match(html, /role="alert"/);
  assert.match(html, /SERVICE_TOKEN has no value\. The profile needs it for ragents\.example\.SERVICE_KEY\./);
  assert.doesNotMatch(html, /ended with code 1/, "instead of the line from the output channel, the understandable reason is shown");
  assert.match(html, /aria-label="Set value for SERVICE_TOKEN and restart workshop"/);
  assert.match(html, />Set value</);
  assert.match(html, />Retry</);
  const without = render(page({ page: "connections", connections: [connection({ state: { kind: "failed", message: "no checkout" }, runs: [], entries: [] })] }));
  assert.match(without, /role="alert"/);
  assert.match(without, />no checkout</);
  assert.doesNotMatch(without, />Set value</, "without a finding the previous reason stays");
});

test("server management reports a differing extension interface with its severity", () => {
  const warning = { level: "warning" as const, text: "RAgents server 0.1.8 predates the extension interface check - update the server to 0.1.9." };
  const error = { level: "error" as const, text: "RAgents extension interface does not match: extension 0.1.8 (interface 1), server 0.1.9 (interface 2) - update the RAgents extension to 0.1.9. The workspace is therefore not registered: executor 7 instead of 8." };
  const warningPage = render(page({ page: "connections", connections: [connection({ versionNotice: warning })] }));
  assert.match(warningPage, /data-notice="warning" role="status">RAgents server 0\.1\.8 predates the extension interface check - update the server to 0\.1\.9\.<\/p>/);
  const failed = render(page({ page: "connections", connections: [connection({ versionNotice: error })] }));
  assert.match(failed, /data-notice="error" role="alert">RAgents extension interface does not match/);
  assert.doesNotMatch(failed, /workshop: RAgents extension/);
  const servers = render(page({ page: "connections", connections: [connection({ versionNotice: error }), connection({ name: "second", address: "http://localhost:4727" })] }));
  assert.match(servers, /data-notice="error" role="alert">RAgents extension interface does not match: extension 0\.1\.8 \(interface 1\), server 0\.1\.9 \(interface 2\)/);
  assert.equal(servers.match(/data-notice=/g)?.length, 1);
  assert.doesNotMatch(render(page()), /data-notice=/);
});

test("messages in both directions are checked before processing", () => {
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "page", page: "start" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "page", page: "runs" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "page", page: "connections" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "page", page: "run" }), false, "openRun leads to the run, not page");
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "page", page: "whatever" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "connect", name: "workshop" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "connect" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "retry", name: "workshop" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "addServer", name: "a", url: "http://x" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "addProfile", name: "a", profileFile: "/x/ragents.config.a.ts" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "updateServer", name: "a", newName: "b", url: "http://x" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "updateServer", name: "a", url: "http://x" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "updateProfile", name: "a", newName: "b", profileFile: "/x/ragents.config.b.ts" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "login", name: "workshop", user: "a", password: "b" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "login", name: "workshop", token: "t" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "login", name: "workshop" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "openRun", name: "workshop", runId: "run-a" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "deleteRuns", name: "workshop", runIds: ["run-a", "run-b"] }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "deleteRuns", name: "workshop", runIds: [] }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "deleteRuns", name: "workshop", runIds: "run-a" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "deleteRuns", name: "workshop" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "newRun", name: "workshop" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "newRun", name: "workshop", entryId: 3 }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "setSecret", name: "SERVICE_TOKEN" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "setSecret", name: "SERVICE_TOKEN", connection: "core" }), true, "a server's error carries its name along");
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "setSecret", name: "SERVICE_TOKEN", connection: 3 }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "setSecret" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "showOutput" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "evil" }), false);
  assert.equal(isPanelStateMessage({ type: "ragents.panel.state", state: { theme: "dark", page: "start", connections: [], profileSuggestions: [] } }), true);
  assert.equal(isPanelStateMessage({ type: "ready" }), false);
});

test("template-only access keeps its templates without exposing free creation or deletion", () => {
  const restricted = connection({ canCreateFree: false, canDelete: false });
  const start = render(page({ connections: [restricted] }));
  assert.match(start, /aria-label="Templates"/);
  assert.doesNotMatch(start, /aria-label="New chat"/);
  const runs = render(page({ page: "runs", connections: [restricted] }));
  assert.match(runs, /Night bus round/);
  assert.doesNotMatch(runs, />Select<|>Delete</);
});

test("one grid groups local days, with full metadata in the row description and a short folder name", () => {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 45);
  const review = {
    id: "run", title: "Review", state: "ended" as const, pendingActions: 0, updatedAt: yesterday.getTime(), notice: "updated" as const, owner: "Team",
    details: [{ label: "Workspace", text: "work/project", icon: "folder" as const }, { label: "Branch", text: "main", icon: "branch" as const }, { label: "Ticket", text: "Task-7" }],
  };
  const runs = [review, { ...review, id: "older", updatedAt: 0 }, ...connection().runs];
  const html = render(page({ connections: [connection({ runs })] }));
  assert.equal(html.match(/<ul aria-label="Runs"/g)?.length, 1);
  assert.equal(html.match(/<h3/g)?.length, 3);
  assert.match(html, />Today<.*>Yesterday<.*>23:45</s);
  assert.match(html, /aria-description="ended, new activity \/ Owner: Team \/ Workspace: work\/project \/ Branch: main \/ Ticket: Task-7/);
  assert.match(html, /aria-label="ended, new activity".*lucide-circle-check/s);
  assert.match(html, /aria-label="Workspace: work\/project"><svg[^>]*lucide-folder.*?>project</s);
  assert.equal(html.match(/data-cell="details"/g)?.length, 2, "duplicate titles in one folder show details across days");
  assert.doesNotMatch(render(page({ connections: [connection({ runs: [review] })] })), /data-cell="details"/);
  const owners = render(page({ connections: [connection({ runs: [review, { ...review, id: "another", owner: "Reviewer" }] })] }));
  assert.match(owners, /data-cell="details"[^>]*>Reviewer</, "different owners stand out even with a common branch");
  for (const query of ["review", "team", "work", "main", "task-7"]) assert.ok(matchesRun(review, query));
  assert.equal(matchesRun(review, "unknown"), false);
  const result = renderToStaticMarkup(createElement(RunList, {
    label: "Runs", query: "main", runs: [review], children: (row) => createElement(RunLine, { ...row, onOpen: () => {} }),
  }));
  assert.match(result, /data-cell="details"[^>]*>main</);
});

test("run history keeps the Runs trigger and lists compact rows before All runs", () => {
  const runs = [
    { ...connection().runs[0]!, id: "older", title: "Review", updatedAt: Date.now() - 172_800_000,
      details: [{ label: "Workspace", text: "/work/project", icon: "folder" as const }] },
    ...connection().runs,
  ];
  const props = { current: "older", runs, onOpen: () => {}, onAll: () => {} };
  const button = renderToStaticMarkup(createElement(RunSwitcher, props));
  assert.match(button, /aria-label="Runs"/);
  assert.match(button, /aria-expanded="false"/);
  assert.match(button, /data-header-label="pages"/);
  const html = renderToStaticMarkup(createElement(RunSwitcherContent, { ...props, inputRef: null, onClose: () => {} }));
  assert.match(html, /aria-label="Search runs".*>Night bus round<.*aria-current="true".*>Review<.*lucide-check.*>project<.*>2d<.*>All runs</s);
  assert.equal(html.match(/aria-current="true"/g)?.length, 1);
  assert.equal(html.match(/data-cell="time"/g)?.length, 2);
  assert.match(html, /aria-label="running"/);
  assert.doesNotMatch(html, /<h3|Delete run|Share \.\.\.|New chat/);
  assert.equal(runs[0]!.id, "older");
  const empty = renderToStaticMarkup(createElement(RunSwitcherContent, { ...props, runs: [], inputRef: null, onClose: () => {} }));
  assert.match(empty, /No runs\..*>All runs</s);
});

test("the list of all local runs names each run's host instead of its folder and keeps notices and missing runs visible", () => {
  const runs: ConnectionView["runs"] = [
    { id: "a", title: "Widget work", state: "idle", pendingActions: 0, updatedAt: 20, origin: { profile: "Dev", place: "widget-shop" } },
    { id: "b", title: "Widget work", state: "running", pendingActions: 0, updatedAt: 30, origin: { profile: "acme", place: "command line" } },
  ];
  const list = (props: object) => renderToStaticMarkup(createElement(RunSwitcherContent, {
    current: "b", runs, inputRef: null, onClose: () => {}, onOpen: () => {}, notices: "notes: Sign-in required", ...props }));
  const html = list({ allLabel: "All runs of Dev", onAll: () => {} });
  assert.deepEqual([...html.matchAll(/data-cell="origin"[^>]*>([^<]*)</g)].map((match) => match[1]), ["acme", "Dev"]);
  assert.doesNotMatch(html, /data-cell="folder"/);
  assert.match(html, /notes: Sign-in required.*All runs of Dev/s);
  assert.doesNotMatch(list({}), /data-all-runs/);
  const split = list({ isOwn: ({ id }: { id: string }) => id === "a" });
  assert.match(split, />This window<\/h3>.*>Dev<.*>Other hosts on this computer<\/h3>.*>acme</s, "this window comes first, even with older runs");
  assert.doesNotMatch(html, /<h3/);
  assert.match(list({ runs: [] }), /No runs\./);
  assert.doesNotMatch(list({ runs: [], incomplete: true }), /No runs\./);
  assert.ok(matchesRun(runs[1]!, "command line"));
});

test("a run of another local host is opened by process and run, never by address", () => {
  const action = (fields: object) => isPanelActionMessage({ type: "ragents.panel", action: "openLocalRun", ...fields });
  assert.deepEqual([{ pid: 42, runId: "run-a" }, { pid: "http://127.0.0.1:4800", runId: "run-a" }, { pid: 42 }].map(action), [true, false, false]);
});

const sharedRuns: ConnectionView["runs"] = [
  { id: "own", title: "Own review", state: "idle", pendingActions: 0, updatedAt: 3, canShare: true, shared: true },
  { id: "plain", title: "Plain run", state: "idle", pendingActions: 0, updatedAt: 2, canShare: true },
  { id: "viewed", title: "Viewed run", state: "idle", pendingActions: 0, updatedAt: 1, owner: "Alice", sharedAccess: "read" },
  { id: "joined", title: "Joined run", state: "idle", pendingActions: 0, updatedAt: 0, owner: "Alice", sharedAccess: "write" },
];

test("bulk selection permits locked and owner-shared runs, but excludes sharees and denied deletion", () => {
  const locked = { ...sharedRuns[1]!, locked: "Unsupported journal format" };
  for (const run of [...sharedRuns, locked]) {
    assert.equal(canDeleteRun(connection(), run), run.sharedAccess === undefined, run.title);
    assert.equal(canDeleteRun(connection({ canDelete: false }), run), false, run.title);
  }
  const html = renderToStaticMarkup(createElement(RunLine, {
    run: locked, time: "now", inline: "", selecting: true, selectable: canDeleteRun(connection(), locked), selected: true, onOpen: () => {},
  }));
  assert.match(html, /<[^>]+(?=[^>]*aria-label="Select Plain run")(?=[^>]*aria-checked="true")[^>]*>/);
  assert.match(html, /Locked: Unsupported journal format/);
});

test("shared runs carry an indicator, a sharee row says what the share permits, and only runs the user may share offer Share ...", () => {
  const html = render(page({ page: "runs", connections: [connection({ runs: sharedRuns })] }));
  const item = (title: string) => new RegExp(`<button[^>]*aria-label="${title}"[^>]*>(.*?)</button>`, "s").exec(html)?.[1] ?? "";
  assert.match(item("Own review"), /aria-label="Shared"><svg[^>]*lucide-users[^>]*>.*?<span class="sr-only">Shared<\/span>/s);
  assert.doesNotMatch(item("Plain run"), /aria-label="Shared/);
  assert.match(item("Viewed run"), /aria-label="Shared with you - view only"><svg[^>]*lucide-eye/);
  assert.match(item("Joined run"), /aria-label="Shared with you - can operate"><svg[^>]*lucide-users/);
  assert.match(html, /<button(?=[^>]*aria-label="Share Own review")(?=[^>]*aria-description="Share \.\.\.")[^>]*>/);
  assert.match(html, /aria-label="Share Plain run"/);
  assert.doesNotMatch(html, /aria-label="Share Viewed run"|aria-label="Share Joined run"/, "a sharee never changes the sharing");
  assert.equal(html.match(/data-cell="share"/g)?.length, 2, "only actionable rows overlay the time");
  assert.match(html, /aria-label="Delete Own review"/);
  assert.match(html, /aria-label="Delete Plain run"/);
  assert.doesNotMatch(html, /aria-label="Delete Viewed run"|aria-label="Delete Joined run"/);
  const without = render(page({ page: "runs", connections: [connection({ canDelete: false })] }));
  assert.doesNotMatch(without, /aria-label="Delete /);
  assert.doesNotMatch(without, /data-cell="share"/, "without sharing or deletion there is no action column");
});

test("home offers Share ... and shows a short notice, such as for a share taken back", () => {
  const html = render(page({ notice: "This run is no longer available to you.", connections: [connection({ runs: sharedRuns })] }));
  assert.match(html, /role="status">This run is no longer available to you\.<\/p>/);
  assert.match(html, /<ul aria-label="Runs" class="[^"]*grid-cols-\[auto_minmax\(0,1fr\)_fit-content/);
  assert.match(html, /aria-label="Share Own review"/);
  assert.doesNotMatch(render(page()), /no longer available/);
});

test("in selection mode a row that cannot be deleted keeps an empty checkbox cell and no checkbox", () => {
  const html = renderToStaticMarkup(createElement(RunList, {
    label: "Runs", query: "", runs: sharedRuns.slice(0, 3), selecting: true,
    children: (row) => createElement(RunLine, { ...row, selecting: true, selectable: row.run.sharedAccess === undefined, onOpen: () => {} }),
  }));
  assert.match(html, /grid-cols-\[auto_auto_minmax\(0,1fr\)_fit-content/);
  assert.match(html, /aria-label="Select Own review"/);
  assert.doesNotMatch(html, /aria-label="Select Viewed run"/);
  assert.match(html, /<li[^>]*><span aria-hidden="true"><\/span><button[^>]*aria-label="Viewed run"/);
});

test("share actions are checked before the host acts on them", () => {
  const share = (sharing: unknown) => isPanelActionMessage({ type: "ragents.panel", action: "share", name: "workshop", runId: "run-a", sharing });
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "openSharing", name: "workshop", runId: "run-a" }), true);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "openSharing", name: "workshop" }), false);
  assert.equal(isPanelActionMessage({ type: "ragents.panel", action: "closeSharing" }), true);
  assert.equal(share({ everyone: null, users: [] }), true);
  assert.equal(share({ everyone: "read", users: [{ userId: "bob", access: "write" }] }), true);
  assert.equal(share({ everyone: "all", users: [] }), false);
  assert.equal(share({ everyone: null, users: [{ userId: "bob", access: "admin" }] }), false);
  assert.equal(share({ everyone: null, users: [{ access: "read" }] }), false);
  assert.equal(share({ everyone: null }), false);
  assert.equal(share(undefined), false);
});
