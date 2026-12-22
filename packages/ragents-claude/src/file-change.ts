import type { FileChange, FileHunk } from "./events.ts";
import { numberFrom, objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";

const FILE_TOOLS = ["Write", "Edit", "NotebookEdit"];

const addedLines = (content: string): readonly FileHunk[] => {
  const lines = content.replace(/\n$/, "").split("\n");
  return content ? [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((line) => `+${line}`) }] : [];
};

/** The change a finished file tool made; undefined for every other tool. */
export const fileChangeFrom = (name: string, input: JsonObject, output: JsonObject, created: boolean): FileChange | undefined => {
  const path = textFrom(input.file_path) ?? textFrom(input.notebook_path);
  if (!FILE_TOOLS.includes(name) || path === undefined || output.staged === true) return undefined;
  if (created || output.type === "create") return { path, kind: "created", hunks: addedLines(textFrom(input.content) ?? "") };
  return {
    path,
    kind: "modified",
    hunks: objectsFrom(output.structuredPatch).map((hunk) => ({
      oldStart: numberFrom(hunk.oldStart),
      oldLines: numberFrom(hunk.oldLines),
      newStart: numberFrom(hunk.newStart),
      newLines: numberFrom(hunk.newLines),
      lines: textsFrom(hunk.lines),
    })),
  };
};
