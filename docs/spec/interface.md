# Interface style guide

## Choose the surface

| What the user needs | Use | Why |
| --- | --- | --- |
| Finish a task or confirm a consequence | `Dialog` with `DialogContent` | It holds focus and locks the affected area. Choose the smallest suitable `scope` and `size`. |
| Inspect or act from the header | `HeaderDropdown` | Details, sharing and scripts open below the header so its other controls stay usable. |
| Inspect something in place | `Popover` with `PopoverContent` | A step or journal entry stays next to its anchor. |
| Pick a command | `DropdownMenu` | A short menu needs only items and keyboard navigation. Reserve a heading for a longer catalog. |
| Visit a destination independent of a run | `WebPlugin.pages` | The host supplies the header button, page address and scrolling. |
| Keep a tool beside the current run | `WebPlugin.workspaceTabs` | The host supplies the window, label, icon and navigation. Use `Tabs` inside a view to switch subviews. |

These rules bind the host and plugin web views. Use the controls in `packages/ui/src/ui`.
Plugins import the public subset from `@ragents/web/ui`. Check value exports in
[`host-api.ts`](../../apps/server/src/host-api.ts) and registration, scopes and lifecycle in
[Web as plugin host](plugins.md#web-as-plugin-host). Mini-apps have their [own API](actor-programs.md).

## Frame and spacing

- One frame per surface. Dialogs, popovers, menus, selects and comboboxes supply the same
  1 px outline, theme corners, popover background and 8 px inset. Use `--backdrop`
  for dimming. Never draw another frame, add a shadow or put a card inside the box.
- Pass `heading` and optional `headerActions` to dialogs and popovers. The shared header
  provides the X. Keep the header visible and let `DialogBody` or the long content scroll.
  Back returns to the previous view. Close dismisses the whole surface.
- Use `Card` for a standalone block and `InteractiveItem framed` for a clickable card.
  The host gives pages an 8 px inset. A panel body takes `p-2` once.
- In the header a visible label stands 4 px beside its icon and 8 px from the edge of its button.
- Use the 4 px grid. Keep a title and its description 2 px apart (`gap-0.5`), related
  controls 4 px (`gap-1`), icon and text 8 px, blocks 12 px and dialog sections 16 px.
- Separate page sections by 32 px (`gap-8`) so a new list cannot read as part of the last
  entry. Name the list in a visible heading, for example "Other local hosts".
  Use `SectionLabel` for groups, a real heading for sections (`SectionHeading` in the host).

## Type, color and state

- Use Tailwind utilities and the tokens in `ui/theme.css`. Put repeated patterns in shared
  components. A view needs no stylesheet of its own. The base is 14 px in the browser
  and the chat size in VS Code (default 13 px), line height 1.4. Spacing stays independent.
  Never set local text sizes, leading, tracking, fonts or palette values.
- Use `type-title` for a title, `type-label` for a group, `type-item` for a name, `type-body`
  for text, `type-meta` with `text-muted-foreground` for secondary facts and `type-caption`
  for a short caption. Weight and tone preserve the hierarchy at larger host sizes.
- Names, files, folders, paths, addresses and numbers use the UI font. `type-code` is for code,
  logs, environment variables and other identifiers. It is monospace at 0.9 of the base, because
  monospace letters look larger and run a third wider. `code` and `pre` have the same size without
  a class. Never use `font-mono` in a view.
- Use `app` for the workspace, `shell` for bars, `background` for pages, `card` for panels
  and `popover` for floating content. Use `foreground` for text, `primary` for emphasis,
  `border` for dividers and `code` with `code-border` for source blocks.
  Text including secondary labels must meet AA in both modes.
- Use `InteractiveItem` for clickable rows and navigation. Set `aria-current`, `aria-pressed`
  or `aria-selected` as appropriate. Shared controls supply subtle `hover` and a 2 px `ring` on
  keyboard focus. Disabled actions stay visibly unavailable.
- Focus has one look: the ring follows the whole outline of the control. `Input` and `Textarea`
  draw it as their edge, a row around a hidden native radio or checkbox draws it on the row, and
  an element without a shared control gets it from the base styles. Never show focus as a line at one
  edge; only menu rows use a fill instead. A view writes no focus colors, borders or shadows. It
  may only move the ring inside where a scroll area would cut it off.
- Every control rests on one quiet surface instead of a frame: `fill` for buttons, inputs,
  selects and the track of a `ToggleGroup`, `fill-hover` under the pointer and `fill-strong`
  for a pressed button, toggle or segment. A chosen row, navigation entry or answer card
  uses the `selected` tint, also without a frame. The accent belongs to the primary action,
  the line under a tab and checked marks. Only `Checkbox`, `Switch`, `RadioGroupItem` and the chat's
  message field keep an outline.
- Controls are 28 px high (`default` and `sm`), so buttons, inputs, selects and segments line
  up in any row. `xs` is 24 px, `lg` 32 px. Leave the height to the component.
- Opening a popup lightly fills its trigger. Expanding a disclosure does not select it.
  Options and menu items mark the choice with a check and heavier text so keyboard highlight
  stays distinct. The highlight of a menu row is its fill, never a focus ring, also for rows
  inside a `HeaderDropdown`: the scroll area would cut the ring off.
- An open **window in the header** has bright text and an accent icon only. Never mark it
  with a fill or a line. Never run a bottom border around rounded corners.
- Pair status with words or a named icon. Use `Badge` tones `success` for completion,
  `warning` for attention, `danger` for failure, `info` for information or queued work,
  `neutral` for idle and `active` for work in progress. Reuse `RunStateIcon` for runs and
  `ConnectionStateIcon` for connections; a starting connection spins like a running run, and
  reduced motion stops both.
  The filled square belongs to `StopButton` or `StopGlyph` alone.

## Entries, settings and forms

- Keep single-line runs, files and journal events compact, without rules. Align folder
  icons and times across groups. Cap the folder column, leave a gap before the time and
  give the name the remaining width. Use `tabular-nums` for times and counts. In the
  merged Local history the origin takes the folder column. Shorten long titles and origins; do not
  wrap them.
  For data columns use `Table` or `DataGrid`.
- Align steps with chat text and keep vertical gaps even. Put the step icon first, then
  its chevron. Show running work with a brightness wave across the text. Leave timestamps
  to the host settings (default right, 4 px gap, no indent).
- For entries with descriptions or actions, put `entry-list` on the parent. It adds 12 px
  above and below each child and a straight 1 px rule between neighbors. Let descriptions
  wrap. Keep icons in their own column so following lines start at the text edge.
- Use `DetailRow` for a fact in a header dropdown. Use `SettingRow` for a setting. Keep its
  label and optional description together opposite the controls. Plugin settings with
  `rowDescription` already get this row from the host.
- Put `@container/form` on a form with `gap-3`. Use `form-row` for each linked `Label` and
  `Input` or `Textarea`. Keep hints and validation by the field. A placeholder disappears
  when typing, so it cannot replace a label.
- Use `Switch` for a boolean setting, `Toggle` for an on/off action, `ToggleGroup` for a
  short choice (`multiple` for independent choices). Segments share one filled track without
  dividers; the chosen one is raised. `ChoiceSelect` keeps one required
  value, `FilterSelect` filters by several. Both switch from segments to a menu above five
  options. Use `Select` with `items` for the labels and `multiple` for several values.
  Search appears by default above eight options. Name the group. Never build a custom
  control or use a native `select`.
- Use tabs to change views, never a `ToggleGroup`. Tabs are plain text with a 2 px accent line
  under the chosen one. Put the divider directly below the list so the line lies on it.
  Windows that share a dock area use the same line. Show counts with a `secondary` badge or a `destructive` one
  when items need attention.

## Actions and feedback

- Use `Button`. Put **Cancel** first as `variant="ghost"` with `type="button"`, then the
  submit action at the right. Use at most one default primary action per view or dialog. Name a
  destructive action explicitly and use `destructive`. Immediate settings need no footer.
- Use `outline` for ordinary actions, `ghost` for quiet row and toolbar actions.
  Use the same size throughout a row (`sm` in toolbars and lists, default in forms,
  `xs` for compact controls, `lg` for the header).
- Keep horizontal padding equal on buttons, toggles and tabs, even when a grip or icon
  appears on hover, so labels stay centered. Give icon buttons a Lucide icon, `size="icon"` (or `icon-xs`, `icon-sm`,
  `icon-lg`) and an `aria-label`. Use `shape="round"` for a circular play button.
  Show a text label when the icon could mean several things.
- Use sentence case and concrete verbs. Say "Stop run" for the run and "Stop work" for the
  turn. Omit filler, repeated titles and instructions that just restate the controls.
  Never use tooltips, native `title` attributes or hover-only information. Touch and keyboard
  users need the same facts. SVG `<title>` and the document title are separate.
- **Empty** lists say what is missing in one muted line. Offer the next action if available.
  Use `Empty` for an entire empty surface.
- **Loading** uses a visible `role="status"` with the current task. Use `StartupNotice` for
  startup, `Spinner` in a pending action and disable repeat submission. Keep existing data.
- **Errors** belong below the entry title at its text edge, never under its icon. Write one
  short sentence in `text-destructive` with `role="alert"`, then place the remedies directly
  below it, or in the action column of a compact row. Use `Alert` for a failure of the whole view. Preserve drafts on failure.

## Wide screens

- Check every view at 2500 px before it ships. The chat, text, forms and lists share
  one limit of 1280 px (`max-w-page`). A label and its control must not drift apart.
- The host centers pages (`WebPlugin.pages`, Runs and Server) within this width. A page sets
  no width of its own unless it needs less.
- Use `size="wide"` for a dialog with several views. It is at most 1280 px wide and 900 px
  high and fills a smaller panel. `size="full"` needs an explicit `max-w-` class.
- Only graphs, images, code comparisons and apps may use the whole window.
- The same limit applies in the browser and VS Code. A VS Code panel is usually narrower.

## Narrow views and hosts

- Respond to container width. Use `min-w-0`, `minmax(0,1fr)`, wrapping actions and
  `wrap-anywhere` for paths. Stack metadata before squeezing names. A truncated value
  needs a way to see the full text. Use `OverflowTabs` when tabs may not fit.
- Below 480 px `SettingRow` moves controls below their label. Below 400 px `DetailRow`
  stacks. At 360 px of form width `form-row` gains a 120 px label column and a 12 px gap.
  A 360 px panel with insets therefore shows the label above the input.
- Use `HeaderLabel` for collapsible labels. Browser windows dock and their buttons can wrap.
  VS Code opens mini-apps in editors and workspace tools from the views menu in the run header.
  Only the browser has a run status bar. Pair `sessionStatus` with a workspace tab for the views
  menu in VS Code. Stop subscriptions while the panel is inactive.

## Recipes

Run `pnpm style-guide` in the checkout to print the path of a standalone HTML file in the
system temp directory. The examples below come from [the fixtures](../../apps/web/tests/style-guide).
Edit the TSX there and run `pnpm style-guide --sync` to update the code blocks.

### Dialog with a form

Keep the label visible and put Cancel before the named submit action.

```tsx
import { useId, useState } from "react";
import { Button, Dialog, DialogContent, DialogFooter, Input, Label } from "@ragents/web/ui";

export default function RenameProject() {
  const id = useId();
  const [name, setName] = useState("demo-project");
  const [open, setOpen] = useState(true);
  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>Rename {name}</Button>;

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent heading="Rename project" size="small">
      <form className="@container/form grid gap-3 overflow-auto" onSubmit={(event) => {
        event.preventDefault();
        setName(String(new FormData(event.currentTarget).get("name")));
        setOpen(false);
      }}>
        <div className="form-row">
          <Label htmlFor={id}>Project name</Label>
          <Input id={id} name="name" defaultValue={name} required />
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit">Rename</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
```

### Header dropdown

Separate entries so a long description stays with its title.

```tsx
import { useState } from "react";
import { FolderIcon } from "lucide-react";
import { Button, HeaderDropdown, HeaderLabel, InteractiveItem } from "@ragents/web/ui";

const projects = [
  ["acme", "Check the latest build and publish the release notes."],
  ["demo-project", "Try the sample data."],
];

export default function ProjectPicker() {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState("acme");
  return <HeaderDropdown label="Projects" open={open} onOpenChange={setOpen}
    trigger={<Button variant="ghost"><FolderIcon /><HeaderLabel collapse="pages">{name}</HeaderLabel></Button>}>
    <ul className="entry-list">
      {projects.map(([title, detail]) => <li key={title}>
        <InteractiveItem className="grid w-full gap-0.5 text-left"
          onClick={() => { setName(title); setOpen(false); }}>
          <span className="type-item">{title}</span>
          <span className="text-muted-foreground">{detail}</span>
        </InteractiveItem>
      </li>)}
    </ul>
  </HeaderDropdown>;
}
```

### Settings page

Keep each control with its label when the row stacks.

```tsx
import { useState } from "react";
import { ChoiceSelect, SettingRow, Switch } from "@ragents/web/ui";

export default function ReportSettings() {
  const [format, setFormat] = useState("csv");
  return <section>
    <h2 className="type-label">Weekly reports</h2>
    <div className="entry-list">
      <SettingRow label="Format" description="Applies to new reports.">
        <ChoiceSelect label="Format" size="sm" value={format} onValueChange={setFormat}
          options={[{ value: "csv", label: "CSV" }, { value: "json", label: "JSON" }]} />
      </SettingRow>
      <SettingRow label="Include drafts">
        <Switch aria-label="Include drafts" />
      </SettingRow>
    </div>
  </section>;
}
```

### List with an error

Align the problem and its remedy with the entry title.

```tsx
import { useState } from "react";
import { FileIcon } from "lucide-react";
import { Button } from "@ragents/web/ui";

export default function Files() {
  const [files, setFiles] = useState(["report.csv", "notes.txt"]);
  return <ul aria-label="Files to import" className="entry-list">
    {files.map((file) => <li key={file} className="flex items-start gap-2">
      <FileIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 justify-items-start gap-1">
        <strong className="type-item">{file}</strong>
        {!file.endsWith(".csv") && <>
          <p role="alert" className="text-destructive">Only CSV files can be imported.</p>
          <Button size="sm" variant="outline"
            onClick={() => setFiles(files.filter((item) => item !== file))}>Remove from list</Button>
        </>}
      </div>
    </li>)}
  </ul>;
}
```

### Plugin tab

Let the host provide the frame and put compact rows directly in the panel.

```tsx
import { ListChecksIcon } from "lucide-react";
import type { WebPlugin } from "@ragents/web/PluginRegistry";
import { Badge } from "@ragents/web/ui";

export default function Checks() {
  return <ul aria-label="Checks" className="grid gap-1 overflow-auto p-2">
    {["Build", "Tests"].map((name) => <li key={name} className="flex items-center justify-between gap-2">
      {name}<Badge tone="success">Passed</Badge>
    </li>)}
  </ul>;
}

export const webPlugin = {
  id: "acme.checks",
  workspaceTabs: [
    { id: "acme.checks.results", label: "Checks", order: 10, Icon: ListChecksIcon, Panel: Checks },
  ],
} satisfies WebPlugin;
```

## Checklist for a new view

- [ ] Correct surface and public controls, one frame, one main action at most.
- [ ] Headings, text edges, gaps and button padding match the examples.
- [ ] Empty, loading, failure and retry work with real data and long paths.
- [ ] Keyboard focus, Escape, touch and accessible names work without hover.
- [ ] At 360 px and 2500 px, light and dark, no clipped controls or hidden messages.
- [ ] The browser and VS Code both offer the intended actions.

## Open limits

Static examples show layout. Portal positioning, focus, scrolling and host navigation
require a live host. `pnpm lint` reports native text fields and hand-built tabs, focus styles,
`font-mono`, and lines around rounded corners in host and plugin views. Source checks cover
literal styles and labels only.
