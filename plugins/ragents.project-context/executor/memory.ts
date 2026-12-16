import path from "node:path";
import { stringify } from "yaml";
import { noteTypes, type NewNote, type NoteType, type Request, type Settings } from "../contract.js";
import { inside, markdown, type Files } from "./files.js";
import { frontmatter, record } from "./markdown.js";

export type Note = Readonly<{
  file: string;
  name: string;
  description: string;
  type?: NoteType;
  pinned: boolean;
  modified: number;
  inbox: boolean;
  body: string;
  text: string;
}>;

export function parseNote(file: string, text: string, modified: number, inbox: boolean): Note {
  const { data, body } = frontmatter(text);
  const metadata = record(data.metadata);
  const time = typeof metadata.modified === "string" ? Date.parse(metadata.modified) : NaN;
  return {
    file, text, body, inbox,
    name: typeof data.name === "string" && data.name.trim() ? data.name : path.basename(file, ".md"),
    description: typeof data.description === "string" ? data.description : "",
    type: noteTypes.find((type) => type === metadata.type),
    pinned: metadata.pinned === true,
    modified: Number.isFinite(time) ? time : modified,
  };
}

export async function readNotes(files: Files, folder: string, inbox: string) {
  const entries = await markdown(files, folder, (file, real) => {
    if (!inside(folder, real)) throw new Error(`Memory link leaves its directory: ${path.relative(folder, file)}`);
    return true;
  });
  const notes: Note[] = [];
  let index: string | undefined;
  for (const { file, entry } of entries) {
    const text = await files.read(entry.real);
    if (file === path.join(folder, "MEMORY.md")) index = text;
    else notes.push(parseNote(file, text, entry.modified, inside(path.join(folder, inbox), file)));
  }
  notes.sort((a, b) => b.modified - a.modified);
  return { index, notes };
}

export function cutIndex(text: string, { indexLines, indexBytes }: Pick<Settings, "indexLines" | "indexBytes">) {
  let end = 0;
  let lines = 0;
  let bytes = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > indexBytes || lines === indexLines) break;
    end += char.length;
    if (char === "\n") lines++;
  }
  return { text: text.slice(0, end), cut: end < text.length };
}

const named = (note: Note, name: string) =>
  [note.name, path.basename(note.file), path.basename(note.file, ".md")].includes(name);

const linked = (source: Note, target: Note) =>
  Array.from(source.body.matchAll(/\[\[([^\]\n]+)\]\]/g)).some((match) => named(target, match[1].trim()));

const short = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

function searchPreview(note: Note, terms: readonly string[]) {
  const body = note.body.toLowerCase();
  const name = note.name.toLowerCase();
  const description = note.description.toLowerCase();
  let first = Infinity;
  for (const term of terms) {
    const position = body.indexOf(term);
    if (position >= 0) first = Math.min(first, position);
    else if (!name.includes(term) && !description.includes(term)) return undefined;
  }
  return first === Infinity ? note.description : note.body.slice(Math.max(0, first - 48));
}

export function queryNotes(notes: readonly Note[], request: Extract<Request, { kind: "read" | "search" | "links" }>) {
  const offset = request.offset ?? 0;
  const note = request.kind !== "search" ? notes.find((item) => named(item, request.name)) : undefined;
  if (request.kind !== "search" && !note) throw new Error("No matching memory note. Search for a name or file name.");
  if (request.kind === "read" && note) {
    const body = note.body.slice(offset, offset + 8000);
    return { body, description: short(note.description, 320), ...(note.type && { type: note.type }), inbox: note.inbox,
      ...(offset + body.length < note.body.length && { next: offset + body.length }) };
  }
  const terms = request.kind === "search" ? request.query.toLowerCase().match(/\S+/g) ?? [] : [];
  const results = [];
  for (const item of notes) {
    let preview = item.body;
    let direction: "from" | "to" | "both" | undefined;
    if (request.kind === "search") {
      if (request.type && item.type !== request.type) continue;
      const match = searchPreview(item, terms);
      if (match === undefined) continue;
      preview = match;
    } else if (note && item !== note) {
      const outgoing = linked(note, item);
      const incoming = linked(item, note);
      if (!outgoing && !incoming) continue;
      direction = outgoing ? incoming ? "both" : "to" : "from";
    } else continue;
    const file = path.basename(item.file);
    results.push({
      name: short(item.name, 120), ...(file !== item.name + ".md" && { file: short(file, 255) }),
      ...(item.type && { type: item.type }), inbox: item.inbox, ...(direction && { direction }),
      preview: short(preview, 160),
    });
    if (results.length > offset + 10) break;
  }
  return { results: results.slice(offset, offset + 10), ...(results.length > offset + 10 && { next: offset + 10 }) };
}

export const inboxFile = (name: string, modified: string, attempt: number) => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 64).replace(/^-|-$/g, "") || "note";
  return `${new Date(modified).toISOString().replace(/[-:.]/g, "")}-${slug}${attempt ? "-" + attempt : ""}.md`;
};

export async function storeNote(files: Files, folder: string, inbox: string, runId: string,
  { note, modified, actor }: { note: NewNote; modified: string; actor: string }) {
  const directory = path.join(folder, inbox);
  if (!inside(folder, directory) || path.dirname(directory) !== folder) throw new Error("Invalid inbox directory.");
  if (!(await files.lookup(directory))) await files.mkdir(directory);
  const entry = await files.lookup(directory);
  if (!entry?.directory || !inside(folder, entry.real) || entry.real === folder)
    throw new Error("The inbox must stay inside the memory directory.");
  const metadata = { type: note.type, node_type: "memory", modified, source: "ragents", runId, actor };
  const header = stringify({ name: note.name, description: note.description, metadata });
  for (let attempt = 0; attempt < 100; attempt++) {
    const file = inboxFile(note.name, modified, attempt);
    if ((await files.lookup(directory))?.real !== entry.real) throw new Error("The inbox changed before creation.");
    try {
      await files.create(path.join(entry.real, file), `---\n${header}---\n${note.body}\n`);
      return "Saved in the memory inbox.";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error("No free inbox file name after 100 attempts.");
}
