import { parse } from "yaml";
import { braceExpand, minimatch } from "minimatch";

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function frontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text);
  if (!match || match.index !== 0) return { data: {}, body: text };
  const body = text.slice(match[0].length);
  try { return { data: record(parse(match[1], { logLevel: "error", maxAliasCount: 50 })), body }; }
  catch { return { data: {}, body }; }
}

export function rulePaths(paths: unknown): string[] {
  if (Array.isArray(paths)) return paths.filter((item): item is string => typeof item === "string" && !!item.trim());
  if (typeof paths !== "string") return [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < paths.length; i++) {
    if (paths[i] === "\\") { i++; continue; }
    if (paths[i] === "{" || paths[i] === "[") depth++;
    if (paths[i] === "}" || paths[i] === "]") depth = Math.max(0, depth - 1);
    if (!depth && paths[i] === ",") { parts.push(paths.slice(start, i)); start = i + 1; }
  }
  return [...parts, paths.slice(start)].map((item) => item.trim()).filter(Boolean);
}

export function matches(paths: readonly string[], relative: string) {
  let count = 1000;
  let bytes = 4 * 1024 * 1024;
  return paths.some((pattern) => {
    const expanded = braceExpand(pattern, { braceExpandMax: count + 1 });
    if (expanded.length > 1) {
      const size = expanded.reduce((sum, item) => sum + Buffer.byteLength(item), 0);
      if (expanded.length > count || size > bytes) return false;
      count -= expanded.length;
      bytes -= size;
    }
    return expanded.some((glob) => !/(?<!\\)\[[^\]]*$/.test(glob) && minimatch(relative, glob.replace(/^\//, ""), {
      matchBase: !glob.includes("/"), dot: true, nocomment: true, nonegate: true, nobrace: true, noext: true, platform: "linux",
    }));
  });
}

function linesOf(text: string) {
  let open = "";
  let comment = false;
  return text.split(/\r?\n/).flatMap((source) => {
    let line = source;
    if (open) {
      const close = /^\s*(`+|~+)\s*$/.exec(line)?.[1];
      if (close?.startsWith(open)) open = "";
      return [{ line, code: true }];
    }
    if (comment || /^\s*<!--/.test(line)) {
      const end = line.indexOf("-->");
      comment = end < 0;
      if (comment || !line.slice(end + 3).trim()) return [];
      line = line.slice(end + 3);
    }
    open = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
    return [{ line, code: !!open }];
  });
}

export const stripComments = (text: string) => linesOf(text).map(({ line }) => line).join("\n");

export type Section = { title: string; body: string; suffix: string };

export function sectionOf(text: string, title: string, punctuation = ""): Section | undefined {
  const lines = linesOf(text);
  const headings = lines.flatMap(({ line, code }, position) => {
    const atx = !code && /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    return atx ? [{ position, rank: atx[1].length, title: atx[2], label: atx[2].toLowerCase() }] : [];
  });
  const find = (query: string) => {
    const target = query.trim().toLowerCase();
    if (!target) return undefined;
    return headings.find((item) => item.label === target) ?? headings.find((item) => item.label.includes(target));
  };
  const full = find(title);
  const selected = full ?? (punctuation ? find(title.slice(0, -punctuation.length)) : undefined);
  if (!selected) return undefined;
  const stop = headings.find((item) => item.position > selected.position && item.rank <= selected.rank);
  const body = lines.slice(selected.position, stop?.position).map(({ line }) => line).join("\n").trimEnd();
  return { title: selected.title, body, suffix: full ? "" : punctuation };
}

export type Import = { raw: string; file: string; title?: string; punctuation: string };
export function imports(text: string): (string | Import)[] {
  const parts: (string | Import)[] = [];
  let span = 0;
  for (const { line, code } of linesOf(text)) {
    if (parts.length) parts.push("\n");
    let start = 0;
    if (code) span = 0;
    else for (const match of line.matchAll(/`+|(?<![\w@."'`\\])@((?:\\ |[^\s#`"'])+)(?:#((?:\\ |[^\s`])+))?/g)) {
      if (match[0].startsWith("`")) {
        if (!span) span = match[0].length;
        else if (span === match[0].length) span = 0;
        continue;
      }
      if (span) continue;
      const alone = match[2] && !line.slice(0, match.index).trim();
      const raw = alone ? line.slice(match.index).trimEnd() : match[0];
      const title = match[2] && raw.slice(match[1].length + 2).replaceAll("\\ ", " ");
      const punctuation = alone ? "" : /(?<![.,;:!?)])[.,;:!?)]+$/.exec(raw)?.[0] ?? "";
      parts.push(line.slice(start, match.index), {
        raw, file: match[1].replaceAll("\\ ", " "), title, punctuation: punctuation === title ? "" : punctuation,
      });
      start = match.index + raw.length;
      if (alone) break;
    }
    parts.push(line.slice(start));
  }
  return parts;
}
