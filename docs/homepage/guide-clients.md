# Web and editors

Use the same runs in the browser, VS Code and its Agents window, and ACP editors; automate them through the API and command-line tools.

## MCP server status

When a run has configured MCP servers, "MCP servers" shows each server's transport, negotiated
protocol, state, error, and tool count. Connections open when an agent first resolves its tools.
Errors stay visible; a call to a disconnected server's known tool reports its cause and starts
reconnection. Tool-list changes appear for agents at their next model step.

Agents use these tools like other native tools, named `mcp__<server>__<tool>`. They also receive
server instructions and connection failures in their prompt. Configure servers in the profile
as described in [Connect MCP servers](guide-getting-started.html#connect-mcp-servers).
Stopping or deleting the run closes its MCP connections.

## Context usage

The ring in the main, actor, and global coordinator chats fills as the active model
context grows. Click it to see used tokens, the context window, and the token count above which
the agent compacts during a turn. The ring shows how many tokens remain before that threshold
and uses the warning color when it is near. Estimates are marked. A model can also summarize
between turns. When its summary is ready, the usual system note appears and the ring measures
the summary and retained context. Sending a message while the agent is still summarizing between
turns cancels that summary and starts your turn. Limits belong to the selected model and apply
from the next turn.
The control also works with read access; script and external runtimes have no built-in context ring.

## Choose the agent for a chat

Clients can fetch `ragents.agents.list` with `{}` before starting a chat. A profile
with two agents might return:

```json
{"defaultAgent":"assistant","agents":[{"name":"assistant","label":"Assistant"},{"name":"reviewer","label":"Reviewer"}]}
```

Pass the chosen name with the first `ragents.chat.send` request:

```json
{"runId":"draft-review","text":"Review this draft.","agent":"reviewer"}
```

Omit `agent` to use the profile default. When the global chat plugin is installed,
`ragents.overseer.createRun` also accepts `{"title":"Draft review","message":"Review this draft.","agent":"reviewer"}`
and allocates the run ID. Read the recorded name from `agent` in `ragents.runs.view`.
A later change of the primary chat actor leaves this name intact.

From the command line, `ragents run "Review this draft." --agent reviewer` makes the same
selection. Omit the option for the default agent.

## Keep and restore context

Long conversations summarize older work automatically. With the bundled context plugin, recent
file excerpts can remain verbatim alongside the summary. An agent can keep important results
explicitly and retrieve earlier originals even after they leave its active context:

| Function | Use |
| --- | --- |
| `context_list({ query: "src/example.ts" })` | Find earlier results by path, tool name, or text, with short references and previews. |
| `context_recall({ reference: "result-3" })` | Restore the original text; use the returned character offset for another page. Native calls also restore images. |
| `context_keep({ references: ["result-3"] })` | Keep an important result verbatim through future compactions. |
| `context_keep({ references: ["result-3"], keep: false })` | Release a previously kept result. |

The retained set has a token budget; oversized results remain available through paged recall.
Keeping results requires `plugin.state.write`; searching and restoring do not. References belong
to this agent's conversation, including context inherited by a fork, and survive a server
restart. A restored file excerpt is a historical snapshot. Read the file again for its current
contents. An incomplete summary leaves the original active context intact.

A profile can require a fresh summary when the agent's instructions or tools change. After a
change, the next turn first summarizes the earlier conversation.
A system note explains the change. Even pinned results enter this summary as prose.
`context_list` and `context_recall` can still recover older originals by their usual references.
`context_keep` can pin results from the new turn onward. Your new message stays verbatim. If
the summary fails, the chat reports the failure and you can send another message to retry.

A plugin can mark results that show a full current state, such as snapshots of an interface,
so that only the newest one stays in the agent's context. Older ones reach the model as a short
note; the chat keeps showing them in full.

A model can also mask older tool results before any summary is due. The agent then sees each
older result as a one-line reference with the call and its size, for example
`Masked tool result result-7: read(file_path="src/app.ts", limit=400) returned 12408 characters. context_recall restores it by this reference.`,
and restores it with `context_recall` when needed. A system note such as "Model context masked:
the model now sees 3 earlier tool results only as one-line references it can restore" marks
each step; the chat keeps showing every result in full. A masked result cannot be kept with
`context_keep`; restore it and keep the restored result instead.

Oversized tool results carry a truncation notice and an `@attachments/<name>` reference to the full text.
The agent reads that file in parts. This also applies to old results after restart. If context
recovery cannot finish a summary, the chat reports its short cause, such as an output limit or an
empty summary; send another message to retry. Compaction reserves room for the next model response,
including reasoning, before requesting it.
This also works within a long tool loop: completed work can move into the summary while the same
turn continues. Its original results and reasoning remain in the journal.

## Selection controls and tables

Short option groups form one segmented control: a lightly filled track in which the selected
segments are raised. A group chooses one value, or several independently when
multiple selection is available. Tab enters the group; arrow keys move between enabled
segments, Home and End move to the first and last, and Space or Enter selects or deselects.
Settings theme and zoom, sharing access levels, and view and grouping choices use these controls.
Single required choices keep the current value when its selected segment is pressed again.
Workspace machine and folder choices use segments for up to five values and selection menus
for longer lists. Model and reasoning selection stay in menus.

Selection menus open below their button, or above when there is less room, and stay at least
as wide as it. Selectors with more than eight choices show a search field. Type part of a label
to narrow the list; matching ignores case. Use the arrow keys to move through the results,
Enter to choose, and Escape to close. "No matching options." means no choice matches the search.

A row of tabs that does not fit its width never cuts a tab off or wraps it into a second row.
The active tab and the tabs before it stay; the rest move into "More tabs" (...) at the end of the
row. Its menu lists exactly the hidden tabs; choosing one shows it and puts its tab at the end of the
row. Use the arrow keys between the visible tabs, Tab to reach "More tabs", and Enter, the arrow keys,
and Escape in its menu. The two Runs tabs, the Settings areas, and
the views of an inspected actor work this way.

Toolbar filters with up to five values show their choices as multiple-selection segments.
Select several values together; "Clear" or deselecting them all removes the restriction.
Longer lists show the filter name and the number of chosen values, or "All" when unrestricted. Open the
dropdown to search and check several values; "Clear" returns it to "All". A dot can identify a
value's color, and a count shows its number of entries in either form.

Large lists fill the available page width as one framed card whose rows are separated by visible lines.
The page scrolls, and the column headers remain visible below a sticky toolbar. A list inside a bounded
panel scrolls within that panel; columns wider than the page scroll sideways with the frame. Click a sortable
column heading to change the row order; expandable group rows show their entry count in a small outlined badge on a
tinted band. Column headings use sentence case on a band of their own with a strong lower edge, and the
sorted column is emphasized. Hovering a row tints it lightly, and a selected row is tinted and framed like every other
selected item. Use the arrow keys, Home, and End to move between rows, Enter or a
double-click to open an entry, and Space to select it when selection is offered or to toggle
a group.
Lists that load incrementally can request more entries near their end and show a loading
status or "Load more" below the rows.

In grids and tables with resize handles, drag the right edge of a column header with a mouse
or touch to change its width, or double-click the handle to fit the visible content. Columns
retain their minimum width; a flexible grid column fills the remaining space. The browser
remembers widths for that list at the same server address. Widen a column to read
the full value of truncated text; columns that allow wrapping grow their rows instead. From a focused resize
handle, Left and Right change the
width (Shift makes larger steps), Home sets the minimum, and Enter or End fits the content.
If saved widths are damaged or saving fails, an error and "Reset column widths" remain
visible. If the browser blocks storage access, the list still shows its initial widths;
"Retry column widths" enables resizing after access returns.

### Chat timestamps

In Settings, open "Appearance" and find "Shape and spacing". The following choices apply
immediately to open chats and mini-apps. Each chat keeps its own visibility switch.

| Control | Choices | Default | VS Code setting |
| --- | --- | --- | --- |
| Timestamp side | Left or Right | Right | `ragents.timestampAlign` |
| Timestamp gap | 0, 2, 4 or 8 px above the time | 4 px | `ragents.timestampGap` |
| Timestamp indent | 0, 4, 8 or 12 px from the chosen edge | 0 px | `ragents.timestampIndent` |

The time sits below your newest message and below the latest answer, next to the copy buttons.
Older messages show theirs when you point at them; the space is always reserved.

### Text size and zoom

The browser uses a 14-pixel base. In VS Code, RAgents follows the chat font size and family;
monospace text follows the editor font family. Code is one step smaller than the surrounding
text, because monospace letters look larger. Changes to those VS Code settings take effect
in open views. RAgents keeps its selected palette. The transcript, steps, times, questions and chat
input share the base size and line height of 1.4 with menus, dialogs and settings.
Secondary information uses a quieter color.
Markdown has the same typography in answers, documents, file previews and mini-apps.

In the browser, "Zoom" under "Appearance" makes the whole interface smaller or larger: 80, 90,
100, 110, 120, 130, or 150 percent, with 100 as the default. Text, controls, spacing, menus, and
mini-apps scale together, immediately and without reloading. The choice is stored in this browser
for the same server address, synchronized with other open tabs, and needs no settings permission.
In VS Code the setting `ragents.zoom` takes its place (see "Settings and behavior of the VS Code
extension").

## Run panel and VS Code extension

The run panel is also available in the browser. `http://localhost:4710/run-panel.html?run=<id>`
shows chat with an addressee selector, mini-app tabs, and the inspection bar on the right.
Without `run` or `page`, it opens the home. `run-panel.html?page=runs` opens the fixed Runs view;
`run-panel.html?page=<id>` opens a page that a plugin adds.
`run-panel.html?layout=app&run=<id>&element=<app-id>` shows one mini-app without the tab bar.
The browser docking layout and addressee are stored per run in the browser. Starting or opening
a run focuses its visible chat input once it is ready, including a remembered chat partner.
Clicking or typing elsewhere while it loads cancels that focus request.

The run title opens "Run details". The full title and any attention notice come first.
Run metadata and start option badges follow, showing each option once. A contributed branch
can appear ahead of the workspace. Connection errors and sharing access appear here too.
Labels and values stack in narrow panels. Branches, paths, process names and errors wrap.
The workspace says where files and commands run; access explains the file, command, and
environment limits on that machine; "Grants" lists every approved path with "Read only" or
"Read and write"; system prompts name their instructions and who receives them.
Running work shows the agent and elapsed time without overlapping. Processes appear as ordinary
rows with their full names, open ports, and individual stop controls.
"Stop run" sits in a separate footer below the facts and directly stops all work and background
commands without confirmation, keeping actors available for your next message. A failure stays
visible in full and can be retried. "Run details", "Run script", and "Share" use the same dropdown below the header,
up to 800 pixels wide with a small inset on the side of their button. Each dims the page below the header and keeps
its content within the available width. The close button, Escape, or clicking outside closes it. Focus returns
to its button unless it has moved elsewhere.

With write rights, the code icon to the right of the window buttons opens "Run script".
The dropdown lists scripts in a single column. Each entry has a play icon beside its name and
the full description below the name. Click anywhere on an entry to select it.
Those you can start come first, the others
follow greyed out with the reason when a script cannot
join this run, because its `RUN.md` does not set `embeddable: true` or because it fixes a start
option to a value the run does not have. A script with parameters asks for values first.
Other scripts start immediately. A spinner and "Starting ..." show progress while further
starts are locked. Once the server accepts the start, the list closes and
the primary actor stays, every start gets a room of its own with its own participants (`name`,
`name-2`, ...), its main view becomes available as an app, and its output and summary appear in
the chat as `@room.handle: ...`. If the start is refused,
the list stays open and shows why. The same button works in the VS Code run panel.

Opening a window without a remembered place splits the largest visible window other than the
main Chat into equal halves. If only Chat is visible, it splits Chat. Wider windows split side
by side, taller windows top and bottom; a square splits side by side. The new window takes the
right or bottom half. This works at every workspace width for mini-apps, Agents, inspection
tools, actor chats, and documents, including apps that appear later. Your dragged windows keep
their places. The active tab is one square filled shape
flush with the strip, without a border, holding its grip, maximize, and close buttons. The strip
clips to the card's rounded top corners. Drag a tab to arrange windows, or drag
the grip on the active tab to move only that window; the other tabs stay in their area.
A compass appears over the area under the pointer: its four sides split that area in half,
and its center merges windows as tabs. Dropping on a tab strip also merges. The four outer
workspace guides dock along the whole edge. A translucent rectangle previews the result.
Escape cancels a drag. Each area, including an empty one, is a rounded, thin-bordered card.
Small gaps separate the cards and the workspace edge; the focused card has an accent border.
Drag the three-dot grips in the gaps to resize areas. Vertical gaps have vertical dots,
horizontal gaps horizontal dots. The grips brighten on hover and use the accent color while
dragging. The tab-strip and flyout drag grips use the same dots.

Dragging the only window to a side of its own area leaves an empty half. Drop another window
there or use "Close area". Moving all windows into another area removes their empty source.
Each tab's X closes that window. Only empty areas have an additional X, when another area
remains. Chat can be closed too. By default, the run header lists Chat, every plugin view shown as a
window, and every app as buttons with their existing icons, whether shown or not; the button of a
visible window has bright text and an icon in the accent color. Closed windows are muted.
Clicking a closed window restores it as a tab in its remembered group if that group still
exists. If the group was removed, it splits the largest visible window by the same rule.
Clicking a window that waits as a background tab brings that tab to the front.
Clicking a visible window focuses its area. All window buttons, "Empty space", and "Reset layout" remain directly available. They fill
the space between the fixed controls first, then continue across the full header width when
needed.

The overview and the open run share a compact header. The run title uses the same text size
as the controls and appears in semibold. Actions such as "Share", "Run script" and "Show app..."
always use icons.

In VS Code and in a browser window narrower than 1200 pixels, the views and "Global coordinator" appear
only as icons. The server name always has an icon: a laptop for this computer, a server for any other.
When space gets short, a long title shortens to a few words. Page labels then give way from
left to right, followed by the server name and finally the
status texts beside the title. Their icons stay visible. Click the title for the full name and
status in Run details. Window buttons keep their titles and continue on further rows when needed.
In very narrow panels even the fixed controls wrap, pushing the workspace down. All actions
remain directly available.
Each window button has a grip at its left edge, shown on hover or focus and always on touch
screens. Drag a button within the header to reorder the buttons across rows; a thin line marks
where it lands. Drag it into the workspace to get the same compass and edge guides as for a tab:
the drop opens or moves that window there. A press without movement still counts as a click,
and Escape cancels the drag. Alt+Left Arrow and Alt+Right Arrow move a focused button. New
windows join at the end.

Every view has either a button in the header or an entry in the views menu. In the menu, the pin
beside an entry moves it to the end of the header; drag its button from there to another place. To
put a button back, drag it onto the menu button, or right-click it and choose "Move to menu"; from
the keyboard, focus it, press Shift+F10, then choose the action with arrow keys and Enter. When all
views have a button, the menu button appears only as a drop target during a button drag. Moving a
button leaves its panel open, closed, or in its current dock area. The menu entry of an already
docked window selects that window; it does not open a second copy.

After the window buttons, "Empty space" is always directly available.
Clicking it adds an empty pane through the same largest-window rule; dragging the button
places the pane on a docking guide. You can add several. An empty
pane is a window like any other: move it, split beside it, merge it as a tab, maximize it, or
close it with X, which removes it. It shows "Drag an app or actor here". Dropping a header
button or a tab anywhere on a shown empty pane, or on the compass center labeled "Replace empty
pane", puts that window in its place. Empty panes survive reload.

"Show app..." follows "Empty space" if you may work in the run; in VS Code it sits after the app
buttons. It lists the mini-apps you may show here: your global apps under "Global apps", then the
apps of your other runs under each run's title, and marks a view the run already shows as "Shown".
Choosing one adds a window titled with the app's name and "(read-only)" and opens it, in VS Code as
an editor tab. The window says "Read-only" and where the app lives, follows the app's state live,
and refuses every action of the app; "Remove" takes the window out of the run for everyone. Another
viewer of a shared run who may not read the app's run sees "This app is not available to you." in
that window, and a removed app or run is reported there the same calm way. The rest of the run
stays as it is.

The "Reset layout" icon after the window buttons and "Empty space"
rebuilds the layout by opening windows in catalog order with the same placement rule, restores
default button positions and order and the views menu, and removes empty panes.
Maximize appears only with multiple areas, in the active tab just
before its X; Restore or Escape returns to the split layout. Tabs support arrow
keys, Home, and End, and focused dividers support arrow keys.

Inspection puts its actor selector in the window title row. A second, horizontally scrollable
row holds the actor name, Stop or Restart, chat display switches, and detail-view icons with
accessible names. The conversation has no separate bottom toolbar.

The menu at the right end of the header contains files, documents, functions, executions,
language-server diagnostics, and to-do lists according to the run and your permissions. A check
marks the open views. A small blue dot on the menu button means that one of them has content or new
activity; the entry says what it is, such as "2 open". Choosing an entry opens its view in a flyout
at the right edge. It stays open until you choose the entry again, click outside, or press X or
Escape. The flyout is 630 pixels wide,
limited by the available space. Its keyboard-accessible "Move into layout" button restores the
view's remembered group when it still exists, otherwise it splits the largest visible window
by the same rule. Dragging onto a guide uses your chosen target.
The flyout has the card frame and a drop shadow; layout cards stay flat.

Drag the grip in the view's header into the workspace to make it a regular window. Its entry stays
in the menu until you move it. The window uses the same tabs, splits, docking guides, maximize,
drag, and close controls as Chat and apps. Closing it hides the view until you choose its entry
again. "Return to sidebar" opens and focuses its flyout instead.

A plugin can also show its view as a window instead of in the menu. Its button then sits with the
window buttons in the run header by default, and the view appears, moves, splits, and closes like
an app. You can move it into the menu like any window button. A small blue
dot on its directly available header button means the view has content or new activity.

The browser remembers areas, sizes, active tabs, closed windows, empty panes, the header button
order, and button positions for each server and run. Flyouts close on reload; saved layouts
with the removed sidebar mode or width also reconcile to a closed flyout. New apps appear without
taking focus. A window that is unavailable for a while, such as the app of a stopped actor or a
view whose run details arrive late, keeps its place: its area gives its space to the others and
its button leaves the header until it returns, then both are back where they were, without taking
the selection from the tab shown meanwhile. While a run loads, such areas stay as empty cards.
The app of a later start of the same run script takes over the area of the earlier one; while both
are shown, each has its own. Only closing a window or "Reset layout" gives up its place. A run
whose details are briefly missing from the server's list keeps its tabs and details meanwhile.
Chat drafts, app input, and visited tool state survive tab switches,
moves, and close/reopen while the run stays open. Hidden panels pause their background refreshes and
receive current run data when shown again; their drafts and existing app frames stay in place.
This does not pause a mini-app's own code inside its frame. Reloading the page restores the
layout but not unsent input.

In VS Code, click an app entry to open or focus its single editor tab; moving that tab between
editor groups does not create a second one. The run panel stays on chat. Its views menu
opens the popout: the same entry, Escape, X, or backdrop closes it, and its selected view is
remembered per run. Plugin views that the browser shows as windows stay in this menu. Questions
and news stay in the chat, and unsent drafts stay with their addressee when you switch actors.
Inspection views that retain their state pause background refreshes while the popout is hidden
and resume with current run data on reopening.

The chip at the left of the chat input names the addressee, the actor your messages go to.
Beside it, a spinner and count show how many subagents are working, excluding the primary actor.
The count stays the same when you choose another addressee; click it to open the graph.
An actor in a room, such as one a run script started, appears with its address `room.handle`;
the actors of the main room appear with their handle alone.
When another actor is selected, the x beside its name returns to the primary actor.
Clicking the chip opens a graph of who created whom drawn from top to bottom, like the
agent view of a coding assistant: the primary actor first among the roots, one level below and connected by
lines the executable actors it started, below those their own subagents. An agent card shows a
state ring beside `@handle`, followed by up to three lines of its task.
TypeScript actors appear as program boxes with square corners, a dashed border, and a thin
code-icon band. They show their display name, active program name, and function and view counts
from the program definition, never input JSON or repeated messages. Without definition metadata,
the card says "Program definition unavailable". The state icon and name are vertically centered
in both kinds.
The ring spins while the actor works and also shows idle, waiting for your input, stopped,
cancelled, or failed work; its accessible label names the state. An agent's task is the
description given when the actor was created, otherwise its full first assignment, otherwise
its display name. Open the actor's chat or Inspection to read its complete task or program facts. Lines into working
actors are highlighted.
The same cards appear in the Agents window, this chooser, and VS Code. Four or more similar siblings, such as 37 rule reviewers named
`review-...`, appear as one stacked group card with their shared handle prefix, their number,
and a count per state; click it to show the members in a frame below it, click again to hide
them. A group that contains the current addressee opens by itself. More children than fit side
by side wrap into further rows. The pop-out has no title and grows with the graph, upward to the
top of the window and across its width; a small graph keeps it compact. A larger graph pans:
drag the background or a group card with the left mouse button, or scroll with the mouse wheel, the
trackpad, or a finger. Panning stops 40 pixels beyond the outermost cards, and a short press on
a card still picks it. The graph opens with the current addressee centered and highlighted.
Clicking an actor makes it the addressee and closes the graph; Tab moves through the cards and
brings a hidden card into view, and Escape, a click outside, or the x in the top right corner
closes. All actors permitted by your access rights are available, including stopped actors.
TypeScript actors require inspection rights.

"Agents" is an ordinary run window once the run state is available. Its browser
header button opens or focuses the same window, revealing it when it is hidden behind another tab
or maximized area. Move, dock, resize, close, and reopen it like a mini-app; its place is remembered
with the run's layout. The graph pans within the window and follows live actor states. Picking an
actor makes it the main chat's addressee while the graph stays open. Its button can move to the
views menu like any window button. In VS Code, "Agents" in the views menu opens the same graph
in the existing tool popout.

In the browser, drag an actor from either graph or the addressee chip
onto the workspace's docking guides to open a separate chat addressed to that actor. Drop on
an empty pane to replace it. The main chat keeps its addressee. Actor windows can be moved,
closed, and reopened from their header buttons, and their positions survive a page reload.
Dropping the same actor again moves its existing window. Escape or a drop outside a target
cancels; Reset layout removes the separate actor windows. In VS Code, dragging any graph card
continues to pan the graph.


The extension lives under `apps/vscode`. All configured **servers** can remain connected at the
same time, while the one **selected server** supplies the visible home, Runs, templates,
and plugin interface. An entry in the `ragents.connections` setting is
either a remote server (`name` and `url`; it connects automatically when activated and the panel asks
for sign-in when needed) or a local profile (`name` and `profileFile`, the path to a
`ragents.config.<profile>.ts`). When activated, the extension starts a local profile silently in
the background with `--port 0`. The server shows "starting" and then "ready", so its interface and
templates are immediately available; a stopped local profile can be started again from Server. The
host runs until the VS Code session ends and terminates with it, even if the window reloads, VS
Code crashes, or it is forcibly closed. Each workspace has its own local runs. Reopen the same
folder or saved workspace to continue them. Windows without a folder share one set of runs.
Opening the same workspace twice joins the first host. When its window closes, a remaining
window starts a replacement. If the host crashes, choose **Retry** in the owning window.
When versions differ, close or update the window named by the message and retry.

On **Server**, **Other local hosts** lists hosts that other windows or
commands started, with their profile first, any folders, kind, version and active turn count when
available. Choose **Refresh** for a new snapshot. This list is read-only. Before starting, the
extension provisions the profile's tools; the web interface comes finished with the host. With a
checkout as host, the host refuses to start while its built-in bundles or its web interface are
outdated and names the build command. If a server distributes a client profile, the extension
fetches it after sign-in like `pnpm connect`, starts its host locally, and supplies the token as
`RAGENTS_TOKEN`. The extension fetches the host itself and needs neither Node.js nor npm on the
machine. A released version comes from the standalone archive of its GitHub release,
`ragents-<version>-<platform>-<arch>.tar.gz` or `.zip` on Windows: the extension reads the
release's `release-manifest.json`, checks the archive against its SHA-256 before unpacking anything,
unpacks it into `<globalStorage>/standalone/<version>/`, and runs the host, its provisioning, and
its tools with the Node.js included in the archive. `RAGENTS_RELEASES_URL` names a mirror with the
same layout (`<url>/v<version>/<file>`, https, plain http only on this machine), set in the
environment or through `ragents.hostEnvironment`. A server deployed from a local build has no
release: if it offers its own host package, the extension downloads it after sign-in, verifies its
SHA-512 integrity, and installs it with npm into `<globalStorage>/hosts/<version>/`. Only this case
needs Node.js 22 with npm on `PATH`; see
[Deploy from a local build](../operations.md#deploy-from-a-local-build). For workstation registration,
each server supplies its RAgents version through
`ragents.plugins.bootstrap`; for a distributed profile, through `ragents.profile.describe`;
for a local profile, the extension supplies its own `ragents.packageVersion` from `package.json`.
Different server versions get separate hosts; a cached version is reused across restarts.
Workstation registration needs no previous local profile or distributing server. Download,
unpacking, and npm output appear in the `RAgents` output channel. The server entry shows the current
step and the progress of the download with its megabytes; if the server names no size, the line
below the entry moves instead of filling. Failures appear there with their cause. A local profile therefore needs no checkout. There is no setting for the host: only an
extension started from a checkout (`scripts/start-vscode.sh`) uses that checkout instead of fetching
a host and runs it with the `node` on `PATH`; its version and contribution states must match the
server, or registration fails without fetching another host.
The status bar shows the number of connected servers and opens the home when clicked. See
the root `README.md` for details.

Install the extension from the Marketplace as `purestate.ragents-vscode` using "Extensions:
Install Extension" or `code --install-extension purestate.ragents-vscode`. The Marketplace
delivers the build for your platform, which carries ripgrep for the `bash` tool (see
[Work on Windows](guide-distributed.html#work-on-windows) for the Windows bash). To install a locally
packaged file, run `pnpm package:vscode`, which builds the universal
`dist/ragents-vscode-<version>.vsix` and one `dist/ragents-vscode-<platform>-<version>.vsix` per
platform, such as `darwin-arm64`, then use "Extensions: Install from VSIX" or
`code --install-extension dist/ragents-vscode-darwin-arm64-<version>.vsix --force`. `scripts/vscode/install-local.sh`
performs both steps with the file for this machine, rebuilds the built-in plugins, and
rebuilds the web interface if it no longer matches its sources, so that hosts from this checkout
start again. The script then restarts manually launched
servers (`scripts/start.sh`, identified by `RAGENTS_LAUNCH=start.sh` in their environment, with logs under
`<data-directory>/logs/server-<time>.log`) and waits for `/health`. Hosts started by the extension
are left alone and restart with the reload. Afterward, reload VS Code with "Developer: Reload
Window" and reopen the run panel. If `code` is not on `PATH`, it is available at
`/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code`. An installed extension
needs no checkout; it fetches the host from `@schlenkr/ragents` when first required by a server
or local profile.

The extension shows the selected server's home, Runs, plugin views, and run panel, plus its own
"Servers" configuration page. All appear in the RAgents panel of VS Code's secondary sidebar.
The view title bar holds only what reaches beyond the selected server: "Run history", "Switch server",
and "New run" and "Refresh" behind "...". Home, Runs, plugin views, and Settings are in the header below it.

"Run history" (history icon) opens the runs directly below the button. The first tab, "Local", lists the
runs of all RAgents hosts on this computer. "This window" comes first with the runs of your local profiles
in the open folder, then "Other hosts on this computer" with those of other VS Code windows and the command
line, each newest first. Beside each run stands where it comes from, for example "Dev, widget-shop" or "Dev,
command line". Every configured server has its own tab.
Type part of a title, folder or origin to narrow the list. Each entry shows its status and last activity;
a check mark shows the open run. Choosing a run on another tab also switches to its server.
Where a server is not connected, its tab offers Sign in, Connect, Start, or Retry instead of runs. On
the Local tab, profiles that are not running and hosts whose runs cannot be read stand below the list.
Press Enter to open the first match; Escape or the same button closes the list.
"All runs" at the end of the list opens the complete Runs page; on the Local tab it names the profile.

A run of another window or of the command line opens in the same view. Your list of servers stays as it
is, and this window does not become a workstation there. New runs start on your own servers: Home, Runs
or another server in "Switch server" leads back to them. If that host ends while its run is open, a
message offers "Back to local runs".

The house in the header opens the resolved home. The Servers page keeps a back action to the
home. There is no Explorer tree in the activity bar. The view
badge counts pending inputs on the selected server, and Refresh refreshes that server.

"Switch server" opens a small menu below the button with the configured servers and local
profiles and their state; a check marks the current one. The button shows a laptop while you work on this
computer and a server icon for a remote server. "Manage servers" opens the Servers page, where
you add, edit and remove connections. The button is always there, also before the first server is set up.
The title `RAgents: <name>` and the server name in the header identify the selection.
The accessible name reads `Server <name>`.
The choice is remembered per workspace; reopening selects it again when still configured,
otherwise the first configured server. Switching changes the interface without stopping
runs or disconnecting other servers or workstations. The selected server supplies its plugin
header already on the home, including its global coordinator when installed. If that server
needs sign-in, is starting, or cannot be reached, the local shell shows its status and the
appropriate sign-in, connect, or retry action on a Servers page showing only this server.

Runs in both hosts and Server in VS Code share a centered content area up to 1280 pixels wide.
Plugin pages use the available width, with equal top and side insets. All panel pages leave 12
spacing units (`pb-12`, the page step, 48 px) below their last content; this space
scales with zoom. The outer header remains full width. Home, Runs, plugin views, global coordinator,
Settings, and Help share the header. An open run places its layout actions in its own header,
without a separate toolbar row. Mini-app buttons use the remaining width between fixed controls,
then continue over the full width in further rows. VS Code opens mini-apps in editor tabs; the
browser opens them in its workspace. A narrow panel shows labelled buttons as icons before it
wraps anything, in the same order as in the browser.

"Runs" beside the house opens a search field above the runs, most recent first. In VS Code it does so
everywhere and shows the same list as "Run history", with the runs of every host on this computer under
"Local" and a tab per configured server. In the browser it does so in an open run, with the current
server's runs; elsewhere it opens the Runs page. A check marks the open run. Type to filter, move with the Up and Down keys,
and press Enter to open a run in the same panel. Escape closes the list. Choose "All runs"
at the bottom to see the full page with templates and sharing controls.

Runs is always the first view beside the house. A plugin can add further views with an icon and
title; the open entry is highlighted, and VS Code or a narrow window shows only the icons. A plugin view
replaces Runs or the open run as plain content on the normal background, and the main area scrolls
as a whole. The house opens the home; opening a run leaves the view. In the browser the address
names Runs as `?page=runs` and a plugin view as `?page=<id>`, so reloading, bookmarking, back, and
forward keep it. A page that does not exist or that you may not see shows the home with a notice.
A run hidden behind a view keeps its input, layout, scroll position, and frames. Plugin pages
mount only while open; a page that fails shows its cause and Retry while navigation stays usable.

**Runs** shows "All runs" and "Shared by me" with the number of runs you shared.
Beside them you can start the server's default template or, if available, "New chat".
Open "Templates" for the remaining choices and their descriptions. If only templates
are allowed and there is no default, the first available template is the primary action.
Without permission to start a run, there are no start controls. From 1200 pixels of panel content
width the "Runs" heading becomes visible. The plus opens a chat, the play icon starts a
template and the sliders ("Set up") open its guide.

Clicking a template starts the run on its server and opens the run panel. Until the run opens,
the start button shows "Starting ..." with a spinner. Other starts are disabled. Cancelling a
folder choice or a guide, or a failed start, releases them and leaves Runs available.
In VS Code a new run works in an open folder of the window, asking you to choose when several
are open. A template that fixes its workspace keeps that choice. Without an open folder, VS Code
asks you to open one and starts no run. During workstation registration, the run waits and a
notification shows the current step. A refused registration leaves an error message and a notice
such as "Workstation not registered:" followed by the reason. A folder refused when the run opens
shows "The run cannot start as prepared:" in chat and sends no message.

A run you started in the browser works in its own folder on the server, and its agent cannot reach
your project. Open that run in VS Code with the project folder open, and the bar above the chat input
shows "Continue in this folder" with the folder and your workstation. Open the entry, choose a folder
if several are open, and click "Continue in a copy". The copy opens with the whole conversation and
works in that folder; the original stays unchanged on the server. A message in the copy says what
changed, and the agent reads it with your next message. Attachments and documents come along; files in
the original's server folder, running commands and access permissions do not. The entry appears only
for your own runs without a template that fixes the workspace. It waits while the run is working. A
run with an open question, a running script, an app or an external agent is refused with the reason.

Until content appears, the panel shows startup progress. A startup or setup error stays in the
same place while chat remains usable; an empty chat without a template has no loading state. If a
run cannot be started, the panel explains why and offers "Back to home". New and existing runs focus the
visible chat input when it becomes writable, including a remembered chat partner.

**All runs** groups runs by last activity under "Today", "Yesterday", and earlier dates.
Today's times show how recently a run changed. Earlier days show local clock times.
Search matches the title, owner, full folder, branch, and other run details. "Hide ended"
filters out finished runs. The search and actions stay visible as you scroll.
Each row shows the state, title, folder name if available, and time. Search results and runs
with the same title and folder name show extra details beside the title. Sharing and
deletion actions replace the time on hover or keyboard focus. They stay visible on touch
devices. "Delete run ..." asks for confirmation. Locked runs show their cause and stay
selectable for deletion. A run shared with you
has no delete button. Selection adds checkboxes and hides row actions. "Shared by me" lists your
outgoing shares and recipients with View or Operate access and offers direct revocation. These
controls are the same in the browser and VS Code.

**Server** is the configuration page. You can add, edit, sign in, sign out, connect,
disconnect, and remove servers with confirmation. "New server" and the shortcut to
`settings.json` are in the page header. Each entry groups the name and address with its
actions, status and any requests for workstation secrets. If a connected server does not accept this window's folders as a workstation, its
entry says "Workstation not registered" with the cause, and new runs there that need the
workstation are refused with it.
Before registration, the entry shows the current step, such as the download of the host or
`Provisioning workstation tools ...`. If no download is reachable, the archive's checksum differs, or
no release exists for the platform, the entry shows the cause in red. Every registration selects and verifies the server's exact
host version and provisions its tools, even if no executor contributions are requested.

Extension and server do not need the same RAgents version: the interface comes from the server,
and only a small contract between the two must match. The extension compares the number of that
contract, its extension interface, with the number each server reports, not the release versions;
while both numbers are equal, a different release shows nothing. A server that reports no number
is older than this check and gets a warning: "RAgents server 0.1.8 predates the extension
interface check - update the server to 0.1.9." A different number is an error: "RAgents extension
interface does not match: extension 0.1.9 (interface 1), server 0.1.10 (interface 2) - update the
RAgents extension to 0.1.10." The lower number decides what to update: the extension, the server,
or for a local profile the local host ("bring the local host to 0.1.9"). The Server row, the
status bar, and a notification show the notice. When the server rejects the workstation because
the workspace executor versions differ or the host the extension uses lacks a plugin bundle the
server's executor carries, or carries it in another version, it is an error that also names the
server's cause: the notice continues with "The workspace is therefore not registered: ...", and
with equal numbers it reads "RAgents revision does not match the server, the workspace is not
registered: ...". The notification appears once per server and message; "Show extension" opens
the extension page for the update, and "Show servers" opens the Servers page.

Every status uses a colored icon and an accessible name with the same vocabulary everywhere. A run is
"running", "stopped", "waiting for input" (with the number of open inputs),
"idle", "ended", "failed", or "cancelled". A
server is "connected", "ready", "starting", "sign-in required",
"unreachable", "stopped", "failed", or "no access". Time is compact and omits "ago": `now`, `5min`,
`3h`, `2d`, then a date after seven days. A function or mini-app name never appears as a status.
Status icons never resemble a stop button: a stopped run is a slashed circle in the warning color,
cancelled work a slashed circle in the muted color, ended work a check mark, and idle work or
a stopped server an empty circle.
Actual stop buttons consistently use a filled red square: "Stop
run" in the run-panel header, Run details footer, and run menu, "Stop work" beside the
chat input, and the stop controls for run processes.

"Stop work" interrupts only the running turn of the actor you chat with. It appears while that
actor has a turn. Chat activity follows the same signal. The text already
written stays, and workers this actor started keep working. Their next report can start a new
turn for the actor. Other actors' work shows in the working-agent count below the input.
Every turn that no message of yours started carries a line about its trigger in the chat, such as
"New turn, triggered by turn.finished of @implementer"; a message from another actor shows quoted below its line. "Stop run" stops all running turns, a
running start, processes, and other external work, without confirmation. Every
active actor remains available, but no turn starts on its own. Above the input, "Stopped"
appears with the number of waiting inputs, if any. Your next message
continues the run and reaches the primary actor together with everything that waited, your
message last; other actors wait until directly addressed again.
To stop a single actor for good, use "Stop" on its actor card. If a chat's actor has
been stopped, the input is replaced by `@handle stopped: <reason>` and, with permission to operate
and inspect the run, "Restart". Restarting the former primary actor makes it the
primary actor again, and the run chat continues.

Click a mini-app in the run panel to open or focus its editor tab. Move and close that tab with
VS Code; opening it again reuses its current group or creates one editor after it was closed. Text artifacts and the journal open as read-only documents, while other artifacts
open in the browser. `RAgents: New run` uses a Quick Pick for the selected server's templates.
The first entry is its default, marked "Default", or the free task without
a template. The commands `RAgents: Disconnect`, `RAgents: Connect`, and
`RAgents: Sign out` apply to the selected run's server or ask when several match.

When the run chat or a hosted mini-app input has focus, VS Code shortcuts such as Cmd/Ctrl+P
and Cmd/Ctrl+Shift+P still work using your keybindings, including key chords. This also applies
to nested hosted mini-app frames. Text entry, selection, undo, and clipboard actions remain in
the input field. After pasting, focus stays in that input, including in nested mini-apps and
when the clipboard is empty. You can continue typing or undo without clicking the input again.
Dictation tools that paste their result, such as HEX, use the same input path.
Keys already handled by the chat or mini-app are not also executed as VS Code commands.
In a regular browser, native keyboard and clipboard behavior remains in use.

For "Auto" and "Full access" on this workstation, VS Code asks once per run and level in a modal dialog that names
the run and explains access to files, commands and the inherited environment. Allowing full access also allows auto. The setting
`ragents.workstation.fullAccess` is `"ask"` by default; `"allow"` permits it without a dialog,
and `"deny"` refuses it. Confirmation is stored in the workstation's data folder and survives
restarts; deleting the run removes it. After a refusal, switch the run back to "Strict" or
confirm the level in VS Code before retrying the operation.

VS Code stores workstation secrets in SecretStorage by server address or local profile
file. Renaming a connection keeps its secrets. Changing its address or profile file selects
the secrets for the new target. Each workstation command with "Auto" or "Full access" receives only
the stored secrets for its connection. They override inherited values starting with the
next command. VS Code skips `RAGENTS_TOKEN` and `RAGENTS_RELAY_TOKEN`. "Strict" commands
receive no stored secrets.

When you connect, VS Code asks about missing secrets that plugins request. You see one
notification per connection and name until you reload the window. Choose "Set" to enter
the value in a masked input. If a host secret has the same name, VS Code offers
"Copy host value" once for that connection and name. Choosing it makes a separate copy
for that connection and leaves the host value in place.

On "Servers", each connection and its "Edit" dialog list the secrets requested by its
plugins and any you added. Each row shows "set" or "missing". Use "Set" to enter or
replace a value and "Remove" to delete it. If the plugin supplies a link, "Open page"
opens the token creation page from the row or notification.

To add a name such as `EXAMPLE_TOKEN`, use "RAgents: Set secret". Choose a connection
if you have several, then select or enter a name. The names requested by that connection's
plugins come first. Use "RAgents: Delete secret" to remove a value from a connection.

For local hosts, use "RAgents: Set host secret" and "RAgents: Delete host secret".
Only host downloads, tool provisioning and local host startup use the names
listed in `ragents.hostEnvironment`.

To make RAgents smaller or larger independently of VS Code's window zoom, set `ragents.zoom`
in VS Code Settings. The value is a percentage from 50 to 200, with 100 as the default;
for example, `"ragents.zoom": 90` makes the whole interface 10% smaller. It applies to the home,
Runs, plugin pages, Server, the run panel, and mini-app editor tabs, including nested mini-apps. Changes take
effect immediately without reloading the page or losing input drafts. Regular browser pages
are unaffected. This scales text, controls, and spacing together. The base text size and UI font follow
VS Code's chat font settings (13 pixels by default); monospace text follows the editor font
family. Changing these settings updates open panels and mini-apps without reloading. The
selected RAgents palette stays in place, and spacing keeps its own scale.

If a server profile requires users, both the selected server's sign-in action and the Server row open the
same sign-in dialog. For a profile with `ACCESS_TOKEN`, the dialog requests that token. User name
and password are stored per server address in VS Code SecretStorage and reused silently next
session. The session token is stored there as well and sent as a bearer token; iframes receive it
in their URL (the server accepts a bearer token or the `access` query parameter for GET requests).
Images, links, and downloads of documents and of the chat never carry it: they load through
short-lived grants that the panel renews while a run is open.
The session survives server restarts and renews on use. By default, it expires after
30 days of inactivity. A password change takes effect at the next server start.
`RAgents: Sign out` revokes the session.

## Share runs

With sign-in, the owner of a run and users with `runs.read.all` can share it with other users of
the same profile. Click "Share ..." at the end of its row in Runs, or "Share" in the run
header. A new empty run offers "Share" before its first message; the choice applies as soon as the
run is created. The "Share run" dropdown opens below the header or the row's share action and
uses the same panel and content in both places. It names the run and shows a list: "Everyone"
first, then every other user of the profile, each row with the segmented choice "Off", "View", or
"Operate". Names and controls line up in two columns; a long name wraps in a
narrow panel, while its control stays on one line.
View lets the user see the run; Operate also lets them work in it within their own permissions. A user gets the higher of
"Everyone" and their own row. Every choice saves the whole sharing immediately and keeps the
dropdown open with the saved state. Access controls are briefly disabled while saving. If the
server refuses, the reason appears inline and the choices return to the server's saved state.
There is no Save or Cancel. Escape or clicking outside closes the dropdown. The panel is the
same in the browser and in VS Code. A people icon on the Share button indicates an active share.

To inspect your outgoing shares together, open Runs and choose "Shared by me". It lists your
shared runs with Everyone and the individual recipients, each marked View or Operate. Search
also matches recipients. "Revoke" removes that recipient's grant. "Revoke all"
removes all sharing of that run. Removing an individual grant keeps access granted through
Everyone. Changes affect the current server state and preserve other recipients' shares.
While a request is pending the revoke buttons are disabled; a refusal stays inline for retry.
You can see your own shares with read-only access, but changing them requires sharing rights.

"View" shows the run, its chat, apps, and journal as far as your own permissions go, but
operates nothing: the run header shows "View only", the chat input is disabled with "Shared with
you for viewing only", and "Stop run", "Run script", answers to questions, and app actions are
missing. "Operate" works in the run within your own permissions, and the header shows "Shared".
In someone else's run that only its owner operates, the chat input says "Only its owner operates
this run"; "Stop run" and the stop button in the chat input stay. A run shared with you is never deleted by you. If a share is taken
back while you have the run open, the panel returns to the home and shows "This run is no longer
available to you."

## Connect an editor over ACP

An editor with Agent Client Protocol support starts `ragents acp` and chats with a run bound to
its project folder. In Zed, add this to your settings:

```json
{
  "agent_servers": {
    "RAgents": { "command": "ragents", "args": ["acp"] }
  }
}
```

The command uses the `developer` profile by default. Set model access in the environment
inherited by the editor and provision the profile's tools once with `ragents provision developer`.
For a different profile, add `"--profile", "/path/to/ragents.config.custom.ts"` to `args`;
`RAGENTS_PROFILE` selects it through the environment. In a checkout, `pnpm ragents acp` is
available; stdio clients must launch `pnpm --silent ragents acp` so pnpm's script banner does not
enter the protocol stream. `--data-dir <folder>` or `DATA_DIR` selects a separate host data folder.
`--set <plugin>.<KEY>=<value>` gives one profile value for the host the command starts. The host stays
when the editor closes, and the command then refuses to start with `--set` until you stop it; put lasting values in
the profile.

The editor receives streamed replies, visible thinking, tool progress, file changes, and the agent's
plan. Cancel interrupts the primary actor's current turn; the next prompt can continue the run.
Supported editors can list runs for the project folder, load their history, and change the
selected model. Questions appear as an editor form when the client supports form elicitation;
otherwise they appear with their options in the chat, and you answer in the next prompt.
The same run remains available in the browser and VS Code under the same user.
Profiles with at most 20 skill templates expose them as slash commands using their template
identifiers. Each command applies the template's prompt and skill, with any text after the
command added as task details, as when starting that template in the web. Closing the editor
connection cancels active prompts and disconnects its
workstations; the host and runs remain available.

The command finds or starts the host like `ragents run`. When no remembered host answers,
`RAGENTS_URL` selects an existing server; `RAGENTS_TOKEN` supplies its bearer token when sign-in
is required. For a server on another machine, the ACP process offers the project folder as a
workstation and runs file and shell
tools there. A network workstation requires a signed-in user on the server. Connection,
sign-in, and folder refusals are reported as protocol errors.

MCP servers supplied by the editor belong to this run and execute on the machine holding its
folder. Their connection definitions and secrets stay outside the journal and model context;
the profile must include `ragents.mcp`. The protocol is stable ACP v1 over stdin and stdout,
with all command logs on stderr. This command's stdio protocol is distinct from the host's
JSON-RPC API described below.

## Show RAgents in the Agents window of VS Code

`ragents ahp` makes RAgents an agent host for the Agents window of VS Code. The window lists your
runs of this machine's folders beside other agents, and you work with them there. The command uses
the Agent Host Protocol over a WebSocket that only this machine reaches. Start it and leave it
running:

```sh
ragents ahp
```

It finds or starts the host like `ragents run`, with the `developer` profile by default;
`--profile`, `RAGENTS_PROFILE`, `--data-dir` and `DATA_DIR` select another one, and `--set` gives one
profile value for a host it starts, as with `ragents acp`. Once it is ready it prints one line with its
address and connection token:

```json
{"url":"ws://127.0.0.1:52100","token":"<connection token>"}
```

Enter both in the user settings of VS Code, the address without `ws://`:

```json
{
  "chat.remoteAgentHosts": [
    { "address": "127.0.0.1:52100", "name": "RAgents", "connectionToken": "<connection token>" }
  ]
}
```

Port and token stay the same on every later start with the same data folder. `--port <n>` chooses
another port and keeps it. `RAGENTS_AHP_TOKEN` sets your own token of at least 16 characters
instead of the generated one. Whoever has the token works with your runs and reads the files in
their folders, so treat it like a password.

What you find in the Agents window:

- The list shows every run bound to a folder on this machine with title, state, time and folder,
  also while it changes in the browser or in the RAgents panel. Opening a run shows the end of its
  history; earlier messages load when you scroll up.
- A new session becomes a run with its first prompt. Choosing a folder alone creates nothing.
- Replies and visible thinking stream in; tool calls show their input, state and result. The to-do
  list of the agent is one entry of the turn that updates in place.
- A question of the agent appears as a form with its options, with a free answer, and with several
  questions at once. An answer given in the browser closes the form, and the other way round.
  Requests for access to a path and stopped tool calls appear the same way with "Allow" and "Deny".
- You choose the model per message, attach files, selections and images, and start skills as slash
  commands, under the same rule of at most 20 skill templates as over ACP.
- A message sent during a turn either steers it or waits for its end, as you choose in VS Code.
  Cancel ends the turn; the next message continues the run.
- The changes view compares the folder with its state at the start of the session, or at its first
  opening here for a run that started elsewhere, and in a Git repository also with the last commit.
  It includes files changed by shell commands and works in folders without a repository. Git must
  be installed.
- The terminal opens your shell in the session's folder on this machine. It runs with your own
  rights, not with the access level of the run, and ends five minutes after no window shows it.
- Deleting a session deletes the run.

`RAGENTS_URL` and `RAGENTS_TOKEN` select an existing server as with `ragents acp`; for a server on
another machine this process offers the session's folder as a workstation, so file and shell tools
run here while `ragents ahp` runs. If the connection to the server breaks, the chat says so and
continues after it is back. Archiving, renaming, marking as unread and restoring a checkpoint are
refused with a message.

## Show Claude Code in the Agents window

`ragents-claude` shows the Claude Code installed on your computer in the same window. It is separate
from RAgents and needs no RAgents host. It is not published yet; start it from the source:

```sh
pnpm ragents-claude
```

It uses your own `claude` with your login and settings. If you are not logged in, run `claude` in a
terminal first. The command prints one line with address and token; enter them in
`chat.remoteAgentHosts` as above, with the name `RAgents Claude`. `--port` and `--data-dir` work as
with `ragents ahp`, `--claude` names another `claude` program, and `RAGENTS_CLAUDE_TOKEN` sets your own
token.

The window lists your recent sessions from all folders, those from the terminal and editors included,
and continues them. Sessions that a script started with `claude -p` are left out. You choose the model and the permission mode, answer questions, and allow or deny tool
calls. Deleting sessions is refused.

A session that is open in a terminal can be read in the window. If you send a message to it, the window asks
whether to take it over. "Take over" ends Claude Code in the terminal, also in the middle of a turn, and continues
here with everything that was finished there. To go back, wait for the end of the turn in the window and run the
`claude --resume` command that the terminal shows. On Windows the message is refused instead; close the
session in the terminal first.

The Claude Code panel of VS Code can share its sessions with the window, so that you work on one
conversation in both. Add this to the user settings of VS Code, with the path of your home folder, and
reload its windows:

```json
{
  "claudeCode.claudeProcessWrapper": "/home/user/.local/share/ragents-claude/claude-relay"
}
```

Messages and replies then appear in both places, and you answer a question or a permission request in
either one. A session at work in the window opens in the panel after the end of its turn; until then the panel
says so. With this setting the panel's list also shows sessions that a program started, and Claude cannot read the
terminals of VS Code. If `ragents-claude` does not run, the panel works alone as before. This does not work on Windows.

## Run external ACP actors

Configured ACP agents run as participants alongside the chat agent and TypeScript actors.
After [configuring adapters](guide-getting-started.html#configure-external-acp-agents),
ask the chat agent to assign work to one of the available runtimes. The actor uses its
adapter's coding tools in the run's workspace, on the server or workstation that holds that
folder.

For agent-driven setup, `model_list` names the configured runtimes and their titles. Select one
with `agent_spawn`, for example through `typescript_eval`:

```ts
await context.functions.agent_spawn({
  name: "reviewer",
  description: "Reviews the proposed changes",
  runtime: "acp.codex",
  tools: null,
  instructions: "Review the changes and report defects with evidence.",
  prompt: "Review the current diff in the workspace.",
});
```

Choose a configured runtime; a missing name is an error that lists the available choices.
External actors own their model and tool selection, so omit `model`, `provider`, `thinking`,
and `forkOf`, and use `tools: null`. The actor needs the inherited `workspace.use` capability
and the shared run workspace; leave `isolateWorkspace` omitted or set it to `false`. Explicit
isolation is rejected. RAgents functions are not offered to their agents. To
subscribe before work begins, omit `prompt`, subscribe to the actor's response events, then send
its task with `actor_input`. Further messages wait for its next turn instead of steering a
running prompt.

Open the actor's chat to see streamed replies, tool progress, plan lines, and any visible thinking. A
permission request appears as a question with the adapter's offered choices and holds its turn
until answered; dismissing it or interrupting the turn cancels the request. Turn interruption
also cancels the adapter's prompt and keeps its partial reply visible. Stopping the actor or
run closes its adapter and terminals.

The actor keeps one external session between turns. Server restart recovery leaves its active
turn interrupted without sending a replacement task. On your next message, its session can
continue only when the adapter advertises session loading and can load it. Otherwise it reports
a blocking cause; no empty conversation silently replaces it. Text is always supported; images
and embedded resources require the adapter's advertised capabilities. Missing installation,
sign-in, unsupported content, and workspace refusals show their causes in the actor's history.

## Control RAgents as an agent

An AI agent working on the same machine controls RAgents through the `ragents` subcommands. In
a checkout, use `pnpm ragents <command>`. These commands are the agent-facing contract: `run` and
`send` wait for the turn to end, and every command returns an exit code.

```sh
ragents provision developer                                  # once per machine
ragents run selftest/workspace-project "Fix the type error in src/broken.ts"
ragents send <runId> "Read README.md and report the passphrase"
ragents journal <runId> --tools
ragents stop <runId>                                         # stop all run work until the next send
ragents stop <runId> --turn                                  # interrupt only the primary actor's active turn
ragents stop --host                                          # stop the remembered host
ragents script <runId>                                       # list the run scripts and whether each can join the run
ragents script <runId> <entry> --input '{"topic":"Launch"}'  # start one inside the running run
ragents run . "Fix the build" --set lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=src/Main.sln   # one profile value for the host it starts
ragents run "Review the change" --share bob --share carol:write   # share the new run before the task goes out
ragents share <runId>                                        # whom the run is shared with
ragents share <runId> bob:write --all read                   # replace the sharing; --none shares with nobody
ragents call --list                                          # methods of the running profile
ragents call ragents.runs.list                               # default params: {}
ragents call acme.demo.inspect '{"name":"demo"}' --raw       # one-line JSON result
ragents --help                                               # same as ragents help
ragents --version                                            # the installed version, same as ragents -v
```

`call <method> [json-params]` sends one JSON-RPC request to an already running host and prints
only its complete result as JSON, pretty by default, on one line with `--raw`. Large results also
arrive in full when piped into another command or redirected to a file. Params default to `{}`
and must be a JSON object. Use `-` to read them from stdin:

```sh
printf '%s' '{"name":"demo"}' | ragents call acme.demo.inspect - --raw
ragents call ragents.api.reference --profile demo
ragents call ragents.api.openrpc --profile demo > openrpc.json
```

With the suggested replies plugin enabled, read the messages the primary actor offers after its
answer with `ragents call ragents.suggestions.current '{"runId":"example"}'`. Send one as the
next message to continue. The list is empty when there is no suggested follow-up.

`call --list` reads the core OpenRPC reference and prints each server method with its one-line
description, including plugin methods; client callbacks are omitted. Like the reference, it
requires `runs.read` and `runs.inspect`. A direct call needs only the called method's rights and
scope. Unknown methods, validation failures, domain errors and connection failures return exit
code 1 and put the error message on stderr. `call` never starts a host, creates a run or opens
an event stream. It uses the same `--profile`, `RAGENTS_PROFILE`, remembered host, `RAGENTS_URL`,
`PORT` and `RAGENTS_TOKEN` resolution described below; the default request deadline is 30 seconds.

Use `ragents hosts` to find local host PIDs, addresses and active turn counts. Hosts of an application
with its own `RAGENTS_HOME` appear only when the command runs with the same variable; see
[RAgents inside your own application](../operations.md#ragents-inside-your-own-application).
`ragents hosts --json` also includes the data directory and start time. Neither form prints
tokens. A host that needs sign-in can show up without a turn count. Agents with the workspace
plugin and administrator access can call `ragents_hosts` to see other hosts and the titles,
states and last activity of their recent visible runs. This tool cannot change those runs.

`run` checks `GET <address>/health` to see whether the profile host is already running. If not,
it starts a detached process with its log at `<data-directory>/host.log`, then records the
address and PID in `<data-directory>/host.json`. It creates a run bound to the absolute folder as
an existing folder on the server (binding `{ machine: "server", folder: { path } }` through
`ragents.startOptions.select`), sends the task (`ragents.chat.send`), and follows
the turn triggered by its message until it ends. Like the web interface and VS Code, it subscribes
to the `ragents.run` channel and reads `ragents.runs.view` after every change, so it needs only
`runs.read` and also works against a server with a different data directory or on another machine.
If the profile does not provide `ragents.workspace.binding` because it creates its own workspace,
the folder remains unbound and the command reports this on stderr.

The folder is optional: `ragents run "<task>" [--entry <template>]` selects no binding, so the
profile's default or the template's fixed start options apply. A single value is always the task,
even if it looks like a path; with two values the first is the folder. If the template fixes
`ragents.workspace.binding` (`fixed-start-options`) and a folder is given anyway, the command fails
with that cause before it creates anything on the server. `--workstation` requires a folder.

Use `--access strict`, `--access auto` or `--access full` to choose a level. Otherwise the template or profile
supplies the default, normally "Strict". The same ownership, server permissions, and
workstation confirmation rules as in the composer apply.

`--workstation <id>` binds the folder on the workstation registered at the host under that ID
instead of the server (binding `{ machine: { client, label }, folder: { path } }`, the label taken
from the registered workstations); `<folder>` is then the path on that workstation. The
counterpart is `pnpm workspace-client <server-url> <folder> --id <id>`. Without a registered
workstation of that ID the command fails and names the registered ones.

`--entry <template>` additionally starts the run through a skill or script template, and
`--parameters <json>` passes a script template's parameters as a JSON object (`ragents.chat.start`).
If that program chooses its chat partner during setup, the task waits instead of failing. `send` performs the
same operation in an existing run. `journal` reads the history from the profile's data directory
without a server, using the same code as `pnpm driver journal`; with `RAGENTS_URL` set, it reads it
from the server through `ragents.runs.events`, which requires `runs.inspect`. `stop <runId>`
stops the whole run through `ragents.runs.stop`: it records the stop before interrupting all
running turns, aborts a running start, and ends processes and other external work. Every active
actor stays active, no turn starts on its own, and incoming inputs wait. `send` continues the run;
its message reaches the primary actor last, after everything that waited. A sub-agent continues
only once it is addressed again. `stop <runId> --turn` interrupts only the active turn
of the run's primary actor through `ragents.runs.interruptTurn`: the run and all actors stay
active, and without an active turn nothing happens. `stop --host` terminates exactly the PID
in `host.json`, never a process pattern, and only if the host at the recorded address reports that same PID from
`/health`; otherwise it fails, leaves the process alone and removes the stale record.
`script <runId>` lists the run scripts through `ragents.runs.scripts`, one per line with id, title,
and the reason if one cannot join; `script <runId> <entry> [--parameters <json>]` starts it inside the
run with its parameters as a JSON object through `ragents.runs.startScript` as the run's user and prints `script: @<handle>, start <n>`;
a refusal is an error with exit code 1. `--json` prints the RPC results instead.

`run --share <user>[:read|:write]` (repeatable, `read` without a level) and `--share-all
<read|write>` share the new run with users of the profile or with all of them, through
`ragents.runs.share` on the fresh run identifier after the start options and before the task; a
refusal, for example a user the profile does not have or a profile without sign-in, ends the
command before anything is sent. `share <runId>` prints whom a run is shared with, one line per
target (`everyone: read`, `bob (Bob): write`, or `nobody`), through `ragents.runs.sharing`;
`share <runId> <user>[:read|:write]... [--all <read|write>]` replaces the whole sharing and prints
the result the same way, `--none` shares the run with nobody. Both need sign-in and only work for
the run's owner or a user with `runs.read.all`; `--json` prints the RPC result. `ragents --help` and `ragents help` show usage and exit with 0; invoking the
command without arguments is an error with exit code 1. `ragents --version` and `ragents -v` print
the version of the installed package and exit with 0.

`--profile <profile|path>` selects something other than `developer`: a profile name beside the
host or the path to a custom `ragents.config.<profile>.ts` anywhere on disk. Resolution matches
`ragents start` and is relative to the caller. `RAGENTS_PROFILE` selects the same profile for all
commands in a shell. The file name determines the profile name, while the profile file supplies
the port and data directory as it does for the server. `stop --host` can therefore find the host
for that exact profile:

```sh
export RAGENTS_TOKEN="$MY_RAGENTS_TOKEN"
ragents run ~/projects/example "Implement work item 1234" \
  --profile ~/profiles/ragents.config.custom.ts \
  --entry custom.tickets.implement-task
ragents stop --host --profile ~/profiles/ragents.config.custom.ts
```

`--set <plugin>.<KEY>=<value>` gives one profile value for the host that `run` starts, and beats the
environment and the profile file. It is repeatable; `host.<KEY>` names the host section, and built-in plugins
may drop `ragents.`. A host reads its values only at startup: if one already runs, `run` creates no run
and names the `ragents stop --host` command to use first. Secrets are refused there and belong in the
environment as `RAGENTS__<PLUGIN>__<KEY>`. The rules are in
[profiles.md](../spec/profiles.md#values-from-the-command-line).

If the profile requires sign-in through `users`, `RAGENTS_TOKEN` must contain the personal token
declared for that user as `token: env("...")` (see `docs/spec/profiles.md`). A password alone is
not enough because the command has no sign-in dialog. If the token is missing, the command says
that the profile requires authentication and asks you to set `RAGENTS_TOKEN` to the user's
personal token.

stdout contains function calls (`> <name>`, then `< <name> <duration>s ok`, `error`, or
`cancelled`) as far as the server shows them to the user (`runs.inspect`), the model response,
and finally the fixed line `run: <id>`. Every question the agent asks in the turn appears as one
line `? [<header>] <question> Options: "<label>" (<description>), ...`, with `(several allowed)`
when it takes several options; the last line of a call ends with
`- answer with: ragents send <runId> "<answer>"`. The turn ends with the questions, and one
message from `send` closes all of them and reaches the agent as its next input, so answer every
question in that text. `journal` shows each question as a `QUESTION` line. Messages from the command itself go
to stderr. With `--json`, the same steps are emitted as newline-delimited JSON instead (`tool`,
`tool-end`, `question` with `id` and `questions` as the agent asked them, `output`, and finally `turn`,
the others carrying the objects of the run view). Exit code 0 means the turn
completed; 2 means it was interrupted; 1 means a failed turn or connection problem. If the event
stream or a request breaks while the command waits, it fails with the cause instead of hanging;
the turn may continue on the server.

The address comes from the profile's `host.json`, then `RAGENTS_URL`, then `host.PORT` and
`host.BIND_ADDRESS` in the profile file. When authentication is required, `RAGENTS_TOKEN` is sent as
a bearer token. The data directory is the server's `DATA_DIR`, then `host.DATA_DIR`, then
`~/.local/share/ragents/<profile>` or `$RAGENTS_HOME/<profile>`; only `journal` without `RAGENTS_URL` reads from it directly
(`<data-directory>/runs/<runId>/journal.jsonl`). When `ragents run` starts a host, you can
open it later in a browser or VS Code. For command line use without the web interface,
start `ragents start developer --no-web` first. `ragents run` reuses that host.
`ragents start` runs in the foreground, writes the same `host.json` and removes it on shutdown,
so `stop --host --profile <profile|path>` handles either startup path. Only `--port 0` cannot be
remembered because it chooses its own port. The short guide for agents is in
`skills-for-agents/ragents/SKILL.md`.

## Operate a browser from the command line

`browser-control` gives any AI agent or script with a shell the browser functions of RAgents. It is a
program of its own in the same package and needs neither a host nor a model. In a checkout it is
`node scripts/package/browser-control.mjs`.

```sh
browser-control install                                      # fetch Chromium, once per machine
browser-control demo open http://localhost:3000 --width 1600 --height 900
browser-control demo click --role button --name "Load"       # by name
browser-control demo act wheel --at 500,400 --amount 2 --caption "The chart zooms in."
browser-control demo compare 0                               # the page at the start next to the page now
browser-control demo video zoom.mp4                          # every act with a caption
browser-control list                                         # the open browsers
browser-control demo close
```

The first argument names the browser. You choose the name at `open`; a name that is already open is
refused, and a name that is not open is an error. Several browsers can be open side by side, each with
its own cookies. A browser stays open between the commands and closes with `close` or after 30 minutes
without a command.

`act` and `compare` write pictures as files and print their paths with what they show, so the agent needs
a way to read images. `close` deletes these pictures; saved videos and screenshots stay. Errors go to
stderr with exit code 1, also for a failed `check`. `browser-control help` lists all commands. The guide
for agents is in `skills-for-agents/browser-control/SKILL.md`.

Agents inside a run use the browser tools of the run instead. Both share the code, not the open browsers.

## Drive runs from external clients

`pnpm driver` (`scripts/driver/run-driver.ts`) creates and controls runs without an interface and
analyzes their journals. It is a testing tool for custom runs and later analysis. An agent should
use `ragents run` instead because it waits and returns meaningful exit codes:

```sh
PRODUCT_PROFILE=showcase pnpm driver new-run                 # creates a run and prints its ID
PRODUCT_PROFILE=showcase pnpm driver send <id> @coordinator "Task ..."
PRODUCT_PROFILE=showcase pnpm driver journal <id> --since 120 --tools
PRODUCT_PROFILE=showcase pnpm driver usage <id>              # model calls and tokens per actor
PRODUCT_PROFILE=showcase pnpm driver stop <id>               # stops all run work until the next message
PRODUCT_PROFILE=showcase pnpm driver stop <id> --turn        # interrupts the primary actor's turn
```

`new-run` starts a run script; without an argument it uses `ragents.reference.shared-actor-list`,
which only `showcase` contains, and `new-run <template>` selects another one.

The address comes from `host.PORT` and `host.BIND_ADDRESS` in the profile file, with
`RAGENTS_DRIVER_URL` as an override; the data directory comes from `DATA_DIR` or the profile
default. If the profile defines users,
`RAGENTS_DRIVER_USER` is required. The driver reads that user's password from the same profile
file and signs in through `POST /api/access/login`. If `ACCESS_TOKEN` is set, it sends that as a
bearer token instead. The driver uses `ragents.chat.start`, `ragents.chat.sendToActor`,
`ragents.runs.view` with `ragents.runs.stop` for `stop`, `ragents.runs.interruptTurn` for
`stop --turn`, and `ragents.runs.list`, while reading the journal directly from
`${DATA_DIR}/runs/<uuid>/journal.jsonl`.

The same methods are available to any client. The API uses JSON-RPC 2.0. Over HTTP, `POST /rpc`
accepts one message per request, while `GET /rpc/stream` delivers server notifications and
requests as Server-Sent Events:

```sh
curl -s http://localhost:4710/rpc -H 'content-type: application/json' \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"ragents.runs.list","params":{}}'
```

The response contains either `result` or `error`; `error.data` provides `code` and `status`.

A run script is started like a function with named parameters. `ragents.runs.scriptParameters`
with `runId` and `entry` returns the parameters a template declares as a closed JSON Schema object
(property kinds string, string with `format: "model"`, integer, number, boolean, or a choice of
strings; required ones under `required`), and `ragents.runs.scripts` lists them per template.
`ragents.chat.start` with `runId`, `entry`, `parameters`, and optional `options` (start option
values by id, for a new run) starts a new run in one call; invalid parameters are refused with
`parameters-invalid` before a run exists, the message naming every violation and all parameters:

```sh
curl -s http://localhost:4710/rpc -H 'content-type: application/json' \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"ragents.chat.start","params":{"runId":"<new-uuid>","entry":"demo.review","parameters":{"topic":"Release notes","rounds":2}}}'
```

A run script whose `RUN.md` sets `embeddable: true` also starts inside a running run:
`ragents.runs.startScript` with `runId`, `entry`, and `parameters` waits and returns the script actor,
its address `room.handle`, and which start of its package this was, or the reason in `error`. The
primary actor stays; every start opens a room of its own, so a repeated start gets its own actors.

`ragents.runs.share` with `runId` and `sharing` (`everyone` and `users` with `userId` and
`access`, each `read` or `write`) replaces whom a run is shared with, also on an identifier without
a run before its first message; `ragents.runs.sharing` reads it together with the users it can be
shared with. Rules, errors, and what each access permits are in `docs/spec/profiles.md`, Sharing in
detail.

If your application supplies its own interface, run `npm install -g @schlenkr/ragents-headless`
and run `ragents start core`. With the full package use `ragents start core --no-web`.
Install only one package globally. Both provide the same `ragents` command.
The headless package supports server plugins and actor backends. React views, plugin
web builds, `ragents connect` and the VS Code interface require `@schlenkr/ragents`.
JSON-RPC, events, sign-in, files, uploads and plugin routes work as usual. Pages, Help,
the stylesheet and plugin web bundles return 404 after the usual access checks.
To use a browser or VS Code, start the full host without `--no-web`.

For stdio in a checkout, run `PRODUCT_PROFILE=core node --import tsx src/main.ts --stdio`
from `apps/server`. Send one JSON message per line and close stdin to stop the host.
The server accepts these options.

- `--stdio` without `--port` runs without HTTP or a web build.
- `--no-web` disables the interface over HTTP, including with `--stdio --port 0`.
- `--port 0`: a private port; the server reports it on stdout as
  `{"ragents":{"url":"...","token":"...","pid":1234}}`.
- `--port N`: fixed port N instead of `host.PORT` from the profile file.
- `--bind-address A`: the interface to listen on instead of `host.BIND_ADDRESS` from the profile
  file, an IPv4 or IPv6 address or `localhost`; without any, profiles without `users` listen on
  `127.0.0.1`, profiles with sign-in on all interfaces, and `--port 0` on `127.0.0.1`.
