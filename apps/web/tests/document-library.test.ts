import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "@schlenkr/quassel";

import { libraryFrom } from "../../../plugins/ragents.documents/web/index";

const prefix = "/api/plugins/ragents.documents";
type LibrarySession = Parameters<typeof libraryFrom>[1];
type Shown = { title: string; file_path?: string; content?: string };

const shown = (id: string, args: Shown, isError = false): Message => ({
  key: id, role: "tool", text: "show_document", tool: { id, name: "show_document", arguments: JSON.stringify(args), result: "Shown to the user.", isError },
});
const sessionOf = (messages: Message[], artifacts: object[] = []): LibrarySession => ({
  messages,
  runView: { id: "run-1", ownerId: "bob", primaryActorId: null, actors: [], inputs: [], turns: [], subscriptions: [], pluginStates: [], actions: [], artifacts },
  session: { id: "run-1" },
} as unknown as LibrarySession);
const listingOf = (...paths: string[]) => ({
  groups: [{ directory: "review", files: paths.map((path) => ({ path, size: 10, modifiedAt: "2026-01-01T10:00:00.000Z" })) }],
  loose: [],
  truncated: false,
});
const idsOf = (library: ReturnType<typeof libraryFrom>) => library.sections.map((section) => [section.label, section.documents.map((document) => document.id)]);

test("a file of the store that the chat shows again and again is listed once, and every chat card still opens it", () => {
  const library = libraryFrom(prefix, sessionOf([
    shown("first", { title: "Report", file_path: "@documents/review/report.md" }),
    shown("second", { title: "Report", file_path: "@documents/review/./report.md" }),
  ]), listingOf("report.md"));
  assert.deepEqual(idsOf(library), [["review", ["file:review/report.md"]]]);
  for (const id of ["first", "second"]) {
    const document = library.unlisted.get(id);
    assert.equal(document?.title, "Report");
    assert.equal(document?.version, "2026-01-01T10:00:00.000Z:10", "the card follows changes of the file");
  }
});

test("a project file and a written text shown several times are listed once with their newest showing", () => {
  const library = libraryFrom(prefix, sessionOf([
    shown("file-1", { title: "Guide", file_path: "docs/guide.md" }),
    shown("text-1", { title: "Summary", content: "Draft" }),
    shown("other", { title: "Guide", file_path: "other/guide.md" }),
    shown("text-2", { title: "Summary", content: "Final" }),
    shown("file-2", { title: "Guide, revised", file_path: "./docs/guide.md" }),
  ]), undefined);
  assert.deepEqual(idsOf(library), [["Shown in chat", ["other", "text-2", "file-2"]]]);
  assert.equal(library.unlisted.get("text-1")?.content, "Draft", "an earlier text stays readable from its card");
});

test("a refused showing and a replaced version of a result stay out of the list", () => {
  const artifact = (id: string, previousVersionId: string | null) => ({
    id, title: "Result", mediaType: "text/markdown", hash: id, size: 5, previousVersionId, createdBy: "a", createdAt: "2026-01-01T10:00:00.000Z",
  });
  const library = libraryFrom(prefix, sessionOf([
    shown("missing", { title: "Plan", file_path: "plan.md" }, true),
    shown("found", { title: "Plan", file_path: "docs/plan.md" }),
  ], [artifact("v1", null), artifact("v2", "v1")]), undefined);
  assert.deepEqual(idsOf(library), [["Results", ["v2"]], ["Shown in chat", ["found"]]]);
  assert.deepEqual([...library.unlisted.keys()].sort(), ["missing", "v1"]);
});
