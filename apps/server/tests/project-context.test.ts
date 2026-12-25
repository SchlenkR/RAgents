import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import test, { type TestContext } from "node:test";
import { Value } from "typebox/value";
import type { JournalEvent, ToolScope } from "@ragents/engine";
import { executorMachine } from "../../../packages/workspace-executor/src/contributions.ts";
import { deferred, postTo, setupRun } from "../../../packages/ragents/tests/support.ts";
import { id, type Request, type Settings } from "../../../plugins/ragents.project-context/contract.ts";
import { execute } from "../../../plugins/ragents.project-context/executor.ts";
import { ancestors, disk, type Files } from "../../../plugins/ragents.project-context/executor/files.ts";
import { load } from "../../../plugins/ragents.project-context/executor/load.ts";
import { frontmatter, matches, rulePaths, sectionOf, stripComments } from "../../../plugins/ragents.project-context/executor/markdown.ts";
import { cutIndex, inboxFile, parseNote, queryNotes, readNotes, storeNote } from "../../../plugins/ragents.project-context/executor/memory.ts";
import { memoryFolder, projects, projectSlug } from "../../../plugins/ragents.project-context/executor/project.ts";
import { accesses, snippetAccesses } from "../../../plugins/ragents.project-context/server/access.ts";
import { settingsFrom } from "../../../plugins/ragents.project-context/server/config.ts";
import { instructionsFor, preload } from "../../../plugins/ragents.project-context/server/journal.ts";
import { memoryTools } from "../../../plugins/ragents.project-context/server/tools.ts";

async function fixture(t: TestContext) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "project-context-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const home = join(temp, "home");
  const user = join(home, ".claude");
  const root = join(home, "work", "demo");
  const memory = join(user, "projects", projectSlug(root), "memory");
  await mkdir(root, { recursive: true });
  const put = async (file: string, text: string) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  const files: Files = { ...disk(), home, own: home };
  const settings = settingsFrom();
  const run = (request: Extract<Request, { kind: "start" | "access" }>, changes: Partial<Settings> = {}) =>
    load(files, root, { ...settings, ...changes }, request);
  const start = (changes?: Partial<Settings>) => run({ kind: "start" }, changes);
  const touch = (path: string, seen: string[] = [], changes?: Partial<Settings>) =>
    run({ kind: "access", files: [{ path }], seen }, changes);
  return { temp, root, home, user, memory, put, files, settings, start, touch };
}

test("user first, ancestors outside the root, ordered local instructions and fallback AGENTS files", async (t) => {
  const { put, user, root, start } = await fixture(t);
  await put(join(user, "CLAUDE.md"), "User");
  await put(join(user, "rules/a.md"), "User rule");
  await put(join(root, "../AGENTS.md"), "Parent");
  await put(join(root, "AGENTS.md"), "Child");
  await put(join(root, ".claude/AGENTS.md"), "Hidden");
  await put(join(root, ".claude/rules/folder/rule.md"), "Rule");
  const fallback = await start();
  assert.deepEqual(fallback.report.files.map((file) => file.path),
    ["~/.claude/CLAUDE.md", "~/.claude/rules/a.md", "~/work/AGENTS.md", "AGENTS.md", ".claude/AGENTS.md", ".claude/rules/folder/rule.md"]);
  assert.doesNotMatch((await start({ mode: "claude-md" })).text, /Child|Hidden|Parent/);
  await put(join(root, "../CLAUDE.local.md"), "Parent local");
  assert.doesNotMatch((await start()).text, /AGENTS/);
  await put(join(root, "CLAUDE.md"), "Primary");
  await put(join(root, ".claude/CLAUDE.md"), "Hidden primary");
  await put(join(root, "CLAUDE.local.md"), "Last");
  assert.deepEqual((await start({ mode: "claude-md-and-agents-md" })).report.files.slice(2).map((file) => file.path),
    ["~/work/CLAUDE.local.md", "~/work/AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md",
      "AGENTS.md", ".claude/AGENTS.md", ".claude/rules/folder/rule.md"]);
  assert.equal(ancestors(root).includes(ancestors(root)[0] && dirname(ancestors(root)[0])), false);
  await put(join(root, "TEAM.md"), "Custom");
  assert.match((await start({ instructionFiles: ["TEAM.md"] })).text, /Custom/);
  assert.equal((await start({ instructions: false, rules: false })).text, "");
});

test("fences, block comments, inline code and section boundaries", () => {
  const text = "Before\n<!--\nhide\n-->\n~~~md\n<!-- visible -->\n~~~\nAfter <!-- inline -->";
  assert.equal(stripComments(text), "Before\n~~~md\n<!-- visible -->\n~~~\nAfter <!-- inline -->");
  const doc = "# Intro\n## Repository Root extra\nwrong\n## Repository Root\n### src/\nsource\n```\n# example\n```\nend\n## Next\nother";
  assert.deepEqual(sectionOf(doc, "repository ROOT"), {
    title: "Repository Root", body: "## Repository Root\n### src/\nsource\n```\n# example\n```\nend", suffix: "",
  });
  assert.match(sectionOf(doc, "Root")!.body, /wrong/);
  assert.equal(sectionOf(doc, "example"), undefined);
});

test("imports expand at their position, handle spaces and sections, preserve mentions and stop at four hops", async (t) => {
  const { files, root, put, settings } = await fixture(t);
  const guide = join(root, "docs/guide.md");
  await put(guide, "## Repository Root\nfirst\n### Details\nmore\n## src/\nsecond\n## Other\nunused");
  await put(join(root, "Design Notes.md"), "notes");
  await put(join(root, "absolute.md"), "absolute file");
  await put(join(root, "CLAUDE.md"), [
    "before @Design\\ Notes.md after", "see @" + join(root, "absolute.md"),
    "@docs/guide.md#Repository Root", "@docs/guide.md#src/", "Missing @docs/guide.md#Absent here",
    '"@Design\\ Notes.md" @"Design Notes.md" @alice user@example.com @scope/name @missing.txt',
    "`@ignored.md`", "'@ignored.md'", '@"ignored.md"', "```md", "@ignored.md", "```", "@1.md",
  ].join("\n"));
  await put(join(root, "ignored.md"), "ignored text");
  for (let i = 1; i <= 5; i++) await put(join(root, i + ".md"), "level " + i + " @CLAUDE.md @" + (i + 1) + ".md");
  let reads = 0;
  const delivery = await load({ ...files, read(file) {
    if (file === guide) reads++;
    return files.read(file);
  } }, root, settings, { kind: "start" });
  assert.equal(reads, 1);
  assert.match(delivery.text, /before[\s\S]*imported by CLAUDE.md: Design Notes.md\]\nnotes[\s\S]*after/);
  assert.match(delivery.text, /absolute file/);
  assert.match(delivery.text, /first\n### Details\nmore[\s\S]*second/);
  assert.match(delivery.text, /Section not found: docs\/guide.md#Absent/);
  assert.match(delivery.text, /@alice user@example.com @scope\/name @missing.txt/);
  assert.match(delivery.text, /@"Design Notes.md"/);
  assert.match(delivery.text, /level 4/);
  assert.doesNotMatch(delivery.text, /level 5|ignored text|unused/);
  assert.equal(delivery.report.files.filter((file) => file.path === "CLAUDE.md").length, 1);
  assert.match(delivery.report.notices.join(" "), /#Absent/);
});

test("section identity follows the resolved heading across aliases, file accesses and whole-file imports", async (t) => {
  const { put, root, start, touch } = await fixture(t);
  await put(join(root, "docs/a.md"), "# Naming Rules\nUse verbs.\n# Other\nWhole file.");
  await symlink(join(root, "docs/a.md"), join(root, "alias.md"));
  await put(join(root, "CLAUDE.md"), "@docs/a.md#naming\n@docs/a.md#Naming Rules\n@alias.md#RULES");
  await put(join(root, "src/CLAUDE.md"), "@../docs/a.md#Nam");
  await put(join(root, "src/example.ts"), "demo");
  const first = await start();
  assert.deepEqual(first.report.files.map((file) => file.path), ["CLAUDE.md", "docs/a.md#Naming Rules"]);
  assert.match(first.text, /docs\/a.md#Naming Rules\]/);
  assert.equal(first.text.split("Use verbs.").length, 2);
  assert.doesNotMatch(first.text, /Whole file/);
  assert.doesNotMatch((await touch("src/example.ts", first.loaded)).text, /Use verbs/);
  await put(join(root, "CLAUDE.local.md"), "@docs/a.md");
  const full = await start();
  assert.equal(full.report.files.at(-1)?.path, "docs/a.md");
  assert.equal(full.text.split("Use verbs.").length, 3);
  assert.match(full.text, /Whole file/);
});

test("imports try the full path or title before treating inline punctuation as prose", async (t) => {
  const { put, root, start, home } = await fixture(t);
  await put(join(root, "README.md"), "Read this");
  await put(join(root, "team.md"), "Without punctuation");
  await put(join(root, "team.md!"), "Exact filename");
  await put(join(root, "docs.md"), "# Naming Rules\nFirst\n# Why?\nSecond\n# Stop!\nThird");
  await put(join(home, "outside.md"), "Outside text");
  await put(join(root, "CLAUDE.md"), [
    "See @README.md.", "Use @team.md! now", "See @docs.md#Naming.,;:!?) again",
    "Check @docs.md#Why? next", "@docs.md#Stop!", "@docs.md#Naming Rules.",
    "Keep @missing.md.) literal", "Blocked @~/outside.md!", "Missing @docs.md#Absent.",
  ].join("\n"));
  const { text, report } = await start();
  assert.match(text, /README.md\]\nRead this\./);
  assert.match(text, /team.md!\]\nExact filename\n now/);
  assert.match(text, /docs.md#Naming Rules\]\n# Naming Rules\nFirst\.,;:!\?\)\n again/);
  assert.match(text, /docs.md#Why\?\]\n# Why\?\nSecond\n next/);
  assert.match(text, /docs.md#Stop!\]\n# Stop!\nThird/);
  assert.match(text, /Section not found: docs.md#Naming Rules\.\]/);
  assert.match(text, /Keep @missing.md\.\) literal/);
  assert.match(text, /Blocked outside permitted roots: ~\/outside.md\]!/);
  assert.match(text, /Section not found: docs.md#Absent\]\./);
  assert.doesNotMatch(text, /Without punctuation|Outside text/);
  assert.equal(report.notices.length, 3);
  assert.equal(report.total, text.length);
});

test("external imports and symlinked rules obey real roots while user imports are trusted", async (t) => {
  const { home, put, user, root, start, touch } = await fixture(t);
  await put(join(home, "shared/a.md"), "Outside text");
  await put(join(user, "trusted.md"), "Trusted file");
  await put(join(root, "CLAUDE.md"), "@~/.claude/trusted.md\n@~/shared/a.md\n@link/a.md");
  await put(join(root, ".claude/rules/a.md"), "Local rule");
  await symlink(join(home, "shared"), join(root, "link"), "dir");
  await symlink(join(home, "shared"), join(root, ".claude/rules/linked"), "dir");
  await symlink(join(home, "shared/a.md"), join(root, "CLAUDE.local.md"));
  const blocked = await start();
  assert.doesNotMatch(blocked.text, /Outside text/);
  assert.match(blocked.text, /Trusted file/);
  assert.match(blocked.text, /Blocked outside permitted roots/);
  assert.equal(blocked.report.notices.length, 4);
  assert.equal((await touch("link/a.md")).text, "");
  await put(join(root, "example.ts"), "demo");
  assert.equal((await touch("example.ts", blocked.loaded)).text, "");
  const allowed = await start({ importRoots: ["~/shared"] });
  assert.equal(allowed.text.split("Outside text").length, 2);
  assert.deepEqual(allowed.report.notices, []);
  await put(join(user, "CLAUDE.md"), "@~/shared/a.md");
  assert.match((await start()).text, /Outside text/);
});

test("and mode skips real files already reached by imports or symlinks", async (t) => {
  const { root, put, start } = await fixture(t);
  await put(join(root, "CLAUDE.md"), "@AGENTS.md");
  await put(join(root, "AGENTS.md"), "Only once");
  await symlink(join(root, "AGENTS.md"), join(root, "CLAUDE.local.md"));
  const both = await start({ mode: "claude-md-and-agents-md" });
  assert.equal(both.text.split("Only once").length, 2);
});

test("scoped rules use their own bases, malformed YAML loads unconditionally and nested instructions have a file limit", async (t) => {
  const { put, user, root, start, touch } = await fixture(t);
  await put(join(root, "src/deep/demo.ts"), "demo");
  await put(join(root, "src/deep/AGENTS.md"), "Deep instructions");
  await put(join(root, "src/CLAUDE.md"), "Source instructions");
  await put(join(root, "src/AGENTS.md"), "Redundant");
  await put(join(user, "rules/a.md"), '---\npaths: "src/**/*.ts"\n---\nUser scoped');
  await put(join(root, "../.claude/rules/b.md"), '---\npaths: ["demo/src/**/*.ts"]\n---\nParent scoped');
  await put(join(root, ".claude/rules/c.md"), "---\npaths: [bad\n---\nUnconditional");
  await put(join(root, "src/.claude/rules/d.md"), "---\npaths: 'deep/*.ts, *.js'\n---\nSource scoped");
  await put(join(root, "src/.claude/rules/extra/e.md"), "Nested rule");
  const initial = await start();
  assert.match(initial.text, /Unconditional/);
  assert.doesNotMatch(initial.text, /paths:|scoped|Nested rule/);
  const first = await touch("~/work/demo/src/deep/demo.ts", initial.loaded);
  assert.match(first.text, /User scoped[\s\S]*Parent scoped[\s\S]*Source instructions[\s\S]*Source scoped[\s\S]*Nested rule[\s\S]*Deep instructions/);
  assert.doesNotMatch(first.text, /paths:|Redundant|Unconditional/);
  assert.equal((await touch("src/deep/demo.ts", first.loaded)).text, "");
  const cut = await touch("src/deep/demo.ts", [], { fileChars: 6 });
  assert.match(cut.text, /Source\n\[Truncated: src\/CLAUDE.md/);
});

test("glob grammar includes basename, root, recursive, bracket, brace and question mark cases", () => {
  assert.deepEqual(rulePaths("*.{ts,tsx}, docs/*.md"), ["*.{ts,tsx}", "docs/*.md"]);
  assert.ok(matches(["*.md"], "a/b.md"));
  assert.ok(matches(["/*.md"], "b.md"));
  assert.ok(!matches(["/*.md"], "a/b.md"));
  assert.ok(!matches(["dir/*.ts"], "a/dir/b.ts"));
  assert.ok(matches(["dir/**/[a-z]?.{ts,tsx}"], "dir/sub/a1.tsx"));
  assert.ok(matches(["dir/**/[a-z]?.{ts,tsx}"], "dir/a1.ts"));
  assert.ok(!matches(["dir/**/[a-z]?.{ts,tsx}"], "dir/12.ts"));
  assert.ok(!matches(["[bad/*.md"], "[bad/b.md"));
});

test("the start budget and warnings name every source without disclosing contents in the report", async (t) => {
  const { put, root, start } = await fixture(t);
  await put(join(root, "CLAUDE.md"), "First instruction");
  await put(join(root, ".claude/CLAUDE.md"), "Second instruction ".repeat(10));
  await put(join(root, "CLAUDE.local.md"), "Third");
  const { text, report } = await start({ fileChars: 5, startChars: 80 });
  assert.match(text, /First instruction/);
  assert.match(text, /Not loaded .*\.claude\/CLAUDE.md/);
  assert.match(text, /Not loaded .*CLAUDE.local.md/);
  assert.deepEqual(report.files, [{ path: "CLAUDE.md", role: "project instructions", chars: 17 }]);
  assert.equal(report.total, text.length);
  assert.match(report.notices[0], /Large file/);
  assert.doesNotMatch(JSON.stringify(report), /First instruction|Second instruction|Third/);
});

test("parallel actors retain their own snapshots and report each distinct completed load once", async (t) => {
  const { root, memory, put, start } = await fixture(t);
  const { runtime, journal, view, agent } = setupRun();
  t.after(() => journal.close());
  const runId = view.id;
  const workers = runtime.spawnAgent({ actorId: view.ownerId, commandId: "spawn-second" }, runId, {
    handle: "second", displayName: "Second", prompt: "Review.", execution: agent.execution, grants: [], toolNames: null,
  });
  const begin = (actorId: string, round = "first") => {
    const input = postTo(runtime, view, actorId, "post-" + round + actorId, "Review.").inputs.at(-1)!;
    const turn = runtime.startTurn({ actorId, commandId: "start-" + input.id }, runId, actorId, input.id).turns.at(-1)!;
    return { runId, actorId, turnId: turn.id };
  };
  const first = begin(agent.id);
  const second = begin(workers.actors.find((actor) => actor.handle === "second")!.id);
  await put(join(root, "CLAUDE.md"), "First instructions");
  await put(join(memory, "MEMORY.md"), "First index");
  const earlier = await start();
  await put(join(root, "CLAUDE.md"), "Other instructions");
  await put(join(memory, "MEMORY.md"), "Other index");
  const later = await start();
  const gate = deferred();
  const slow = preload(runtime, async () => { await gate.promise; return earlier; }, first);
  assert.equal(await preload(runtime, async () => later, second), later.text);
  gate.resolve();
  assert.equal(await slow, earlier.text);
  const noRead = async () => assert.fail("A refresh must reuse the actor's snapshot");
  assert.equal(await preload(runtime, noRead, first), earlier.text);
  assert.equal(await preload(runtime, noRead, second), later.text);
  assert.match(instructionsFor(runtime, first), /First instructions$/);
  assert.match(instructionsFor(runtime, second), /Other instructions$/);
  const reports = () => runtime.events(runId).filter((event) =>
    (event.type === "plugin.state-replaced" || event.type === "plugin.state-patched") && event.payload.pluginId === id);
  assert.equal(reports().length, 2);
  assert.doesNotMatch(JSON.stringify(reports()), /First instructions|Other index/);
  for (const { actorId, turnId } of [first, second])
    runtime.finishTurn({ actorId, commandId: "end-" + turnId, turnId }, runId, actorId, { turnId, outcome: "completed" });
  const both = [first, second].map(({ actorId }) => begin(actorId, "next"));
  await Promise.all(both.map((turn) => preload(runtime, async () => later, turn)));
  assert.equal(reports().length, 3);
  for (const turn of both) assert.match(instructionsFor(runtime, turn), /Other instructions$/);
});

test("tool paths cover edits, copy, language server files and only simple shell reads", () => {
  for (const name of ["read", "write", "edit"]) assert.deepEqual(accesses(name, { file_path: "file" }), [{ path: "file" }]);
  assert.equal(accesses("copy", { source: "a", destination: "b" }).length, 2);
  assert.deepEqual(accesses("roslyn_open", { root: "demo.sln" }), [{ path: "demo.sln" }]);
  assert.deepEqual(accesses("typescript_diagnostics", { paths: ["file"] }), [{ path: "file" }]);
  for (const command of ["cat x", "head -n 2 x", "tail -5 'x'", "sed -n '2,5p' x"])
    assert.deepEqual(accesses("bash", { command, cwd: "src" }), [{ path: "x", cwd: "src" }]);
  for (const command of ["cat x y", "head x | tail", "ls", "cat *.md"]) assert.deepEqual(accesses("bash", { command }), []);
});

test("a snippet contributes its source and its own successful file accesses", () => {
  let sequence = 0;
  const event = (type: "tool.call.started" | "tool.call.source" | "tool.call.completed" | "tool.call.failed",
    toolCallId: string, file?: string): JournalEvent => {
    const meta = { actorId: "alice", runId: "run", eventId: String(++sequence), sequence, schemaVersion: 3 as const,
      commandId: toolCallId, correlationId: null, causationId: null, occurredAt: "2026-01-01T00:00:00Z" };
    const call = { turnId: "turn", toolCallId, name: toolCallId === "eval" ? "typescript_eval" : "read" };
    switch (type) {
      case "tool.call.started": return { ...meta, type, payload: { ...call, input: file ? { file_path: file } : {} } };
      case "tool.call.source": return { ...meta, type, payload: { ...call, path: file ?? null, code: "" } };
      case "tool.call.completed": return { ...meta, type, payload: { ...call, output: null } };
      case "tool.call.failed": return { ...meta, type, payload: { ...call, error: "Missing file" } };
    }
  };
  const events = [
    event("tool.call.started", "eval"),
    event("tool.call.source", "eval", "snippet.ts"),
    event("tool.call.started", "eval:function:1", "demo.ts"),
    event("tool.call.completed", "eval:function:1"),
    event("tool.call.started", "eval:function:2", "missing.ts"),
    event("tool.call.failed", "eval:function:2"),
    event("tool.call.started", "other", "unrelated.ts"),
    event("tool.call.completed", "other"),
    event("tool.call.completed", "eval"),
  ];
  assert.deepEqual(snippetAccesses(events.reverse(), "alice", "eval"), [{ path: "snippet.ts" }, { path: "demo.ts" }]);
});

test("linked worktrees prefer the main tree, then the checkout, then the bound folder", async (t) => {
  assert.equal(projectSlug("/home/user/My Docs"), "-home-user-My-Docs");
  assert.equal(projectSlug("/srv/_work/app.v2"), "-srv--work-app-v2");
  const { root, user, files, put, settings } = await fixture(t);
  const main = join(root, "../main");
  const gitdir = join(main, ".git/worktrees/demo");
  await put(join(root, ".git"), "gitdir: " + relative(root, gitdir));
  await put(join(gitdir, "commondir"), "../..\n");
  const sub = join(root, "sub");
  await mkdir(sub);
  assert.deepEqual(await projects(files, sub), [main, root, sub]);
  const folder = (dir: string) => join(user, "projects", projectSlug(dir), "memory");
  assert.equal(await memoryFolder(files, sub, settings, false), folder(main));
  for (const dir of [sub, root, main]) {
    await mkdir(folder(dir), { recursive: true });
    assert.equal(await memoryFolder(files, sub, settings, false), folder(dir));
  }
  assert.equal(await memoryFolder(files, sub, { ...settings, memoryDirectory: "~/fixed" }, false), join(files.home, "fixed"));
  assert.deepEqual(await projects(files, main), [main]);
});

const noteText = (name: string, modified: string, body = "Remember this.") =>
  `---\nname: ${name}\ndescription: Some context\nmetadata:\n  type: project\n  pinned: true\n  extra: keep\n  modified: ${modified}\n---\n${body}`;

test("index respects complete UTF-8 characters and line boundaries, followed by newest pinned notes", async (t) => {
  const { memory, put, start } = await fixture(t);
  assert.deepEqual(cutIndex("one\ntwo\nthree", { indexLines: 2, indexBytes: 40 }), { text: "one\ntwo\n", cut: true });
  assert.deepEqual(cutIndex("a\u00e9x", { indexLines: 2, indexBytes: 2 }), { text: "a", cut: true });
  assert.deepEqual(cutIndex("a\u00e9", { indexLines: 2, indexBytes: 3 }), { text: "a\u00e9", cut: false });
  await put(join(memory, "MEMORY.md"), "Intro\nMore");
  await put(join(memory, "first.md"), noteText("first", "2020-01-01"));
  await put(join(memory, "second.md"), noteText("second", "2022-01-01"));
  await put(join(memory, "third.md"), noteText("third", "2021-01-01"));
  await put(join(memory, "other.md"), "Not pinned");
  const { text, report } = await start({ pinned: 2, indexLines: 1 });
  assert.match(text, /Intro[\s\S]*Index limited[\s\S]*second.md[\s\S]*third.md/);
  assert.doesNotMatch(text, /More|first.md|Not pinned/);
  assert.deepEqual(report.files.map((file) => file.role), ["memory index", "pinned memory note", "pinned memory note"]);
  assert.equal(parseNote("example.md", "plain", 42, false).modified, 42);
});

test("memory search requires every term across fields and centers previews on the earliest body hit", () => {
  const text = "Before ".repeat(30) + "Alpha here " + "middle ".repeat(40) + "then Beta";
  const note = parseNote("example.md", noteText("Topic", "2020-03-01", text), 1, false);
  const search = (query: string) => {
    const page = queryNotes([note], { kind: "search", query });
    assert.ok("results" in page);
    return page.results;
  };
  const [match] = search("  BETA\tcontext   topic\nalpHa ");
  assert.match(match.preview, /Alpha here/);
  assert.doesNotMatch(match.preview, /Beta/);
  assert.deepEqual(search("alpha Beta"), [match]);
  assert.deepEqual(search("alpha missing"), []);
  assert.equal(search("context TOPIC")[0].preview, "Some context");
  assert.deepEqual(search(" \t "), search(""));
});

test("queries page notes and body excerpts, filter by type and follow both name and file links", () => {
  const primary = parseNote("one.md", noteText("Topic", "2020-03-01", "[[two]] [[Three]] " + "x".repeat(9000)), 1, false);
  const notes = [primary, parseNote("two.md", noteText("Two", "2020-03-02", "[[Topic]]"), 2, true),
    parseNote("three.md", noteText("Three", "2020-03-03"), 3, false),
    ...Array.from({ length: 15 }, (_, i) => parseNote("other" + i + ".md", "See [[one]]", i, false))];
  const links = queryNotes(notes, { kind: "links", name: "one" });
  assert.ok("results" in links);
  assert.equal(links.next, 10);
  assert.deepEqual(links.results.slice(0, 3).map((entry) => entry.direction), ["both", "to", "from"]);
  assert.equal(links.results[0].inbox, true);
  const read = queryNotes(notes, { kind: "read", name: "Topic" });
  assert.ok("body" in read);
  assert.equal(read.body.length, 8000);
  assert.equal(read.next, 8000);
  const rest = queryNotes(notes, { kind: "read", name: "one.md", offset: read.next });
  assert.ok("body" in rest && read.body + rest.body === primary.body);
  const search = (query: string, offset = 0, type?: "feedback" | "project") => {
    const page = queryNotes(notes, { kind: "search", query, type, offset });
    assert.ok("results" in page);
    return page;
  };
  assert.equal(search("context").results.length, 3);
  assert.equal(search("Topic", 0, "project").results.length, 2);
  assert.equal(search("Topic", 0, "feedback").results.length, 0);
  assert.equal(search("SEE").next, 10);
  assert.equal(search("SEE", 10).results.length, 5);
  assert.ok(search("xxx").results[0].preview.length <= 160);
  assert.throws(() => queryNotes(notes, { kind: "read", name: "../../outside.md" }), /No matching/);
});

test("exclusive inbox creation leaves every existing byte intact and supplies server-owned metadata", async (t) => {
  const { root, user, put, settings, files } = await fixture(t);
  const folder = join(user, "projects", projectSlug(root), "memory");
  const note = { name: "Demo: review", type: "feedback" as const, description: "Use after review", body: "Prefer short answers." };
  const modified = "2026-03-04T05:06:07.000Z";
  const request = { kind: "store" as const, note, modified, actor: "alice" };
  const command = { settings, request };
  await execute(files, root, "test-run", command);
  const inbox = join(folder, settings.inbox);
  const file = join(inbox, inboxFile(note.name, modified, 0));
  const first = await readFile(file);
  assert.match(basename(file), /^20260304T050607000Z-demo-review.md$/);
  const data = frontmatter(first.toString()).data;
  assert.deepEqual(data, { name: note.name, description: note.description, metadata: {
    type: "feedback", node_type: "memory", modified, source: "ragents", runId: "test-run", actor: "alice",
  } });
  assert.deepEqual(await readdir(folder), [settings.inbox]);
  const index = Buffer.from("Existing\r\nindex\n");
  await put(join(folder, "MEMORY.md"), index.toString());
  await Promise.all(["a", "b"].map((actor) => storeNote(files, folder, settings.inbox, "new", { ...request, actor })));
  assert.deepEqual(await readFile(file), first);
  assert.deepEqual(await readFile(join(folder, "MEMORY.md")), index);
  const { notes } = await readNotes(files, folder, settings.inbox);
  assert.equal(notes.length, 3);
  assert.ok(notes.every((item) => item.inbox && item.type === "feedback"));
  const off = { ...settings, memoryWrite: false };
  assert.deepEqual(memoryTools(off, async () => "").map((tool) => tool.name), ["memory_read", "memory_search", "memory_links"]);
  await assert.rejects(execute(files, root, "test-run", { settings: off, request }), /disabled/);
});

test("a memory link or an inbox pointing outside the memory directory is refused", async (t) => {
  const { memory, temp, settings, files } = await fixture(t);
  const outside = join(temp, "outside");
  await mkdir(memory, { recursive: true });
  await mkdir(outside);
  await symlink(outside, join(memory, settings.inbox), "dir");
  await assert.rejects(readNotes(files, memory, settings.inbox), /leaves/);
  await assert.rejects(storeNote(files, memory, settings.inbox, "run", {
    note: { name: "Review", description: "Test", type: "project", body: "Decision" },
    modified: new Date().toISOString(), actor: "alice",
  }), /inbox must stay/);
  assert.deepEqual(await readdir(outside), []);
});

test("memory function schemas reserve attribution for the host and return bounded results without paths", async (t) => {
  const { root, memory, settings, files } = await fixture(t);
  const tools = memoryTools(settings, (runId, request) => execute(files, root, runId, { settings, request }));
  const scope = { caller: { actorId: "alice", runId: "example" } } as ToolScope;
  const call = async (name: string, input: object) => {
    const tool = tools.find((entry) => entry.name === name)!;
    assert.ok(Value.Check(tool.schema, input));
    const result = await tool.run(scope, "call", input as never);
    assert.ok(Value.Check(tool.resultSchema, result));
    assert.ok(!JSON.stringify(result).includes(memory));
    return result;
  };
  const input = { name: "Review", description: "Use for examples", type: "feedback", body: "Prefer short answers." };
  const store = tools.find((tool) => tool.name === "memory_store")!;
  assert.ok(!Value.Check(store.schema, { ...input, actor: "other", modified: "yesterday" }));
  assert.equal(await call("memory_store", input), "Saved in the memory inbox.");
  const [note] = (await readNotes(files, memory, settings.inbox)).notes;
  const metadata = frontmatter(note.text).data.metadata as Record<string, string>;
  assert.equal(metadata.actor, "alice");
  assert.equal(metadata.runId, "example");
  assert.equal(new Date(metadata.modified).toISOString(), metadata.modified);
  assert.deepEqual(await call("memory_read", { name: input.name }), {
    body: input.body + "\n", description: input.description, type: input.type, inbox: true,
  });
  assert.deepEqual(await call("memory_search", { query: "answers" }), {
    results: [{ name: input.name, file: basename(note.file), type: input.type, inbox: true, preview: input.body }],
  });
  assert.deepEqual(await call("memory_links", { name: input.name }), { results: [] });
});

test("an own home replaces the personal instructions and memory of the user", () => {
  assert.equal(executorMachine("/tools").ragentsHome, homedir());
  process.env.RAGENTS_HOME = "/srv/acme/ragents";
  try {
    assert.equal(executorMachine("/tools").ragentsHome, "/srv/acme/ragents");
    assert.equal("userDirectory" in settingsFrom(), false, "the machine that reads the files decides, not the server");
  } finally { delete process.env.RAGENTS_HOME; }
});

test("with an own home a project below the user's home reads nothing from the user's .claude", async (t) => {
  const { temp, home, user, root, put, files, settings } = await fixture(t);
  const own = join(temp, "acme");
  for (const name of ["CLAUDE.md", "AGENTS.md", "rules/a.md"]) await put(join(user, name), "Private to the user");
  await put(join(root, "../AGENTS.md"), "Parent");
  await put(join(own, ".claude/CLAUDE.md"), "Acme");
  const isolated = await load({ ...files, own }, root, settings, { kind: "start" });
  assert.match(isolated.text, /Acme/);
  assert.match(isolated.text, /Parent/);
  assert.doesNotMatch(isolated.text, /Private to the user/);
  const link = join(temp, "linked-home");
  await symlink(home, link);
  assert.doesNotMatch((await load({ ...files, home: link, own }, root, settings, { kind: "start" })).text, /Private to the user/);
  const explicit = await load({ ...files, own }, root, { ...settings, userDirectory: "~/.claude" }, { kind: "start" });
  assert.match(explicit.text, /Private to the user/);
  assert.equal(await memoryFolder({ ...files, own }, root, settings, false), join(own, ".claude", "projects", projectSlug(root), "memory"));
  assert.equal(await memoryFolder(files, root, settings, false), join(home, ".claude", "projects", projectSlug(root), "memory"));
});

test("invalid settings fail by key, and a disabled user directory removes default memory functions", () => {
  for (const [key, value] of Object.entries({
    MODE: "invalid", INSTRUCTIONS: "maybe", INBOX: "../away", INDEX_LINES: "-1", PINNED: "2.5", MEMORY_ROOT: "local",
    INSTRUCTION_FILES: '["../file"]', IMPORT_ROOTS: '[42]', FILE_CHARS: "0", START_CHARS: "none",
  })) {
    const setting = "PROJECT_CONTEXT_" + key;
    const variable = `RAGENTS__PROJECT_CONTEXT__${setting}`;
    process.env[variable] = value;
    try { assert.throws(() => settingsFrom(), new RegExp(setting)); }
    finally { delete process.env[variable]; }
  }
  for (const value of ["", "null"]) {
    process.env.RAGENTS__PROJECT_CONTEXT__PROJECT_CONTEXT_USER_DIRECTORY = value;
    try { assert.deepEqual(memoryTools(settingsFrom(), async () => ""), []); }
    finally { delete process.env.RAGENTS__PROJECT_CONTEXT__PROJECT_CONTEXT_USER_DIRECTORY; }
  }
});
