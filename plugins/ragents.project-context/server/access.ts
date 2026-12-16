import type { JournalEvent } from "@ragents/engine";
import type { FileAccess } from "../contract.js";

const languages = ["typescript", "roslyn", "fsharp"];
export const fileTools = ["read", "write", "edit", "copy", "bash",
  ...languages.flatMap((id) => [id + "_open", id + "_diagnostics"])];

function bashPath(command: string) {
  const match = /^\s*(?:(?:cat|head|tail)(?:\s+(?:-n\s*\d+|-\d+))?|sed\s+-n\s+['"]?[\d,$]+p['"]?)\s+(?:--\s+)?(?:"([^"\$`]+)"|'([^']+)'|([^\s;|&$<>`*?'"\\]+))\s*$/.exec(command);
  return match && (match[1] ?? match[2] ?? match[3]);
}

export function accesses(name: string, args: unknown): FileAccess[] {
  if (!fileTools.includes(name) || !args || typeof args !== "object") return [];
  const input = args as Record<string, unknown>;
  if (name === "bash") {
    const file = typeof input.command === "string" && bashPath(input.command);
    return file && !file.startsWith("-") ? [{ path: file, ...(typeof input.cwd === "string" && { cwd: input.cwd }) }] : [];
  }
  const paths = name === "copy" ? [input.source, input.destination]
    : name.endsWith("_diagnostics") ? [input.root, ...Array.isArray(input.paths) ? input.paths : []]
    : name.endsWith("_open") ? [input.root] : [input.file_path];
  return paths.flatMap((file) => typeof file === "string" && file ? [{ path: file }] : []);
}

export function snippetAccesses(events: Iterable<JournalEvent>, actorId: string, callId: string) {
  const completed = new Set<string>();
  const files: FileAccess[] = [];
  for (const event of events) {
    if (event.actorId !== actorId) continue;
    if (event.type === "tool.call.completed" && event.payload.toolCallId.startsWith(callId + ":function:"))
      completed.add(event.payload.toolCallId);
    if (event.type === "tool.call.source" && event.payload.toolCallId === callId && event.payload.path)
      files.push({ path: event.payload.path });
    if (event.type !== "tool.call.started") continue;
    const { toolCallId, name, input } = event.payload;
    if (toolCallId === callId) break;
    if (completed.has(toolCallId)) files.push(...accesses(name, input));
  }
  return files.reverse();
}
