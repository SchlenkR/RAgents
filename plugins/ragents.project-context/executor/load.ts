import { createHash } from "node:crypto";
import path from "node:path";
import type { Delivery, Request, Settings } from "../contract.js";
import { discover, locations, touched, type Source } from "./discovery.js";
import { expand, type Files } from "./files.js";
import { imports, sectionOf, stripComments, type Import, type Section } from "./markdown.js";
import { cutIndex, readNotes } from "./memory.js";
import { memoryFolder } from "./project.js";

const sourceKey = (real: string, title?: string) =>
  createHash("sha256").update(real + "\0" + (title?.toLowerCase() ?? "")).digest("hex");

async function importFile(files: Files, parent: string, { file, title, punctuation }: Import) {
  const find = async (name: string, suffix: string) => {
    const target = name.startsWith("~/") ? expand(files.home, name) : path.resolve(path.dirname(parent), name);
    const entry = await files.lookup(target);
    return entry && !entry.directory ? { target, entry, suffix } : undefined;
  };
  const exact = await find(file, "");
  if (exact || title || !punctuation || file === punctuation) return exact;
  return find(file.slice(0, -punctuation.length), punctuation);
}

export async function load(files: Files, folder: string, settings: Settings,
  request: Extract<Request, { kind: "start" | "access" }>): Promise<Delivery> {
  const access = request.kind === "access";
  const location = await locations(files, folder, settings);
  const { root, show, allowed } = location;
  const targets = access ? await touched(files, folder, root, request.files) : undefined;
  const seen = new Set(access ? request.seen : []);
  const loaded: string[] = [];
  const report: Delivery["report"] = { files: [], notices: [], total: 0 };
  const blocks: string[] = [];
  const cache = new Map<string, string>();
  const sources: Files = {
    ...files,
    async read(file) {
      const cached = cache.get(file);
      if (cached !== undefined) return cached;
      const text = await files.read(file);
      cache.set(file, text);
      return text;
    },
  };
  let remaining = settings.startChars;
  let exhausted = false;
  const notice = (message: string) => {
    report.notices.push(message);
    return `[${message}]`;
  };
  const blocked = (file: string) => notice(`Blocked outside permitted roots: ${show(file)}`);

  async function include(source: Source, chain: readonly string[] = [], section?: Section, memory = false): Promise<string> {
    const { entry: { real }, file, role, trusted } = source;
    const name = show(file) + (section ? "#" + section.title : "");
    const key = sourceKey(real, section?.title);
    if (seen.has(key)) return "";
    let body = section?.body ?? stripComments(source.body ?? await sources.read(real));
    const header = `[${role}: ${name}]\n`;
    const cut = access && body.length > settings.fileChars;
    if (cut) body = body.slice(0, settings.fileChars);
    const cost = header.length + body.length + (report.files.length ? 2 : 0);
    if (!access && (exhausted || cost > remaining)) {
      exhausted = true;
      seen.add(key);
      return notice(`Not loaded (start budget): ${name}. Use file tools to read it.`);
    }
    seen.add(key);
    loaded.push(key);
    remaining -= cost;
    const item = { path: name, role, chars: body.length };
    report.files.push(item);
    if (!access && body.length > settings.fileChars) report.notices.push(`Large file: ${name}`);
    const ancestors = [...chain, real];
    const render = async (token: Import) => {
      const match = await importFile(files, file, token);
      if (!match) return token.raw;
      const { target, entry } = match;
      const permitted = trusted || allowed(entry.real);
      const cycle = ancestors.includes(entry.real);
      const selected = permitted && !cycle && token.title
        ? sectionOf(await sources.read(entry.real), token.title, token.punctuation) : undefined;
      const suffix = selected?.suffix ?? (token.title ? token.punctuation : match.suffix);
      const replaced = token.raw.length - suffix.length;
      remaining += replaced;
      item.chars -= replaced;
      if (!permitted) return blocked(target) + suffix;
      if (cycle) return suffix;
      if (token.title && !selected) {
        const title = token.title.slice(0, token.title.length - suffix.length);
        return notice(`Section not found: ${show(target)}#${title}`) + suffix;
      }
      const nested = await include({ file: target, entry, trusted, role: `imported by ${show(file)}` }, ancestors, selected);
      return nested ? "\n" + nested + suffix + "\n" : suffix;
    };
    const pieces = [header];
    if (memory || chain.length >= 4) pieces.push(body);
    else for (const token of imports(body)) pieces.push(typeof token === "string" ? token : await render(token));
    if (cut) pieces.push("\n" + notice(`Truncated: ${name}. Use file tools to read the rest.`));
    return pieces.join("");
  }

  if (!targets || targets.length) {
    const discovered = await discover(sources, settings, location, targets, (file) => {
      const key = sourceKey("blocked:" + file);
      if (seen.has(key)) return;
      seen.add(key);
      loaded.push(key);
      blocks.push(blocked(file));
    }, (real) => seen.has(sourceKey(real)));
    for (const source of discovered) blocks.push(await include(source));
  }
  const instructions = blocks.filter(Boolean).join("\n\n");
  const memory: string[] = [];
  if (!access && settings.memoryRead) {
    const directory = await memoryFolder(files, root, settings, false);
    const { index, notes } = await readNotes(files, directory, settings.inbox);
    const add = async (file: string, role: string, body: string) => {
      const entry = await files.lookup(file);
      if (!entry) throw new Error(`Memory disappeared during loading: ${show(file)}`);
      memory.push(await include({ file, entry, role, body, trusted: false }, [], undefined, true));
    };
    if (index !== undefined) {
      const { text, cut } = cutIndex(index, settings);
      const file = path.join(directory, "MEMORY.md");
      await add(file, "memory index", text);
      if (cut) memory.push(notice(`Index limited: ${show(file)}. Use file tools to read the rest.`));
    }
    for (const note of notes.filter((item) => item.pinned).slice(0, settings.pinned))
      await add(note.file, "pinned memory note", note.text);
  }
  const text = [instructions, ...memory].filter(Boolean).join("\n\n");
  report.total = text.length;
  return { text, instructionChars: instructions.length, report, loaded };
}
