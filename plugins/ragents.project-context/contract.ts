export const id = "ragents.project-context";
export const operation = id + ".execute";

export type Settings = Readonly<{
  /** Missing means the default of the machine that reads the files, which can have a home of its own. */
  userDirectory?: string | null;
  instructions: boolean;
  instructionFiles: readonly string[];
  agentsFiles: readonly string[];
  mode: "claude-md-or-agents-md" | "claude-md-and-agents-md" | "claude-md";
  rules: boolean;
  onAccess: boolean;
  importRoots: readonly string[];
  memoryRead: boolean;
  memoryWrite: boolean;
  memoryRoot: string | null;
  memoryDirectory: string | null;
  inbox: string;
  indexLines: number;
  indexBytes: number;
  pinned: number;
  fileChars: number;
  startChars: number;
}>;

export const noteTypes = ["user", "feedback", "project", "reference"] as const;
export type NoteType = typeof noteTypes[number];
export type NewNote = { name: string; description: string; type: NoteType; body: string };
export type FileAccess = { path: string; cwd?: string };
export type Request =
  | { kind: "start" }
  | { kind: "access"; files: readonly FileAccess[]; seen: readonly string[] }
  | { kind: "read"; name: string; offset?: number }
  | { kind: "search"; query: string; type?: NoteType; offset?: number }
  | { kind: "links"; name: string; offset?: number }
  | { kind: "store"; note: NewNote; actor: string; modified: string };

export type LoadReport = {
  files: { path: string; role: string; chars: number }[];
  notices: string[];
  total: number;
};
export type Delivery = { text: string; instructionChars: number; report: LoadReport; loaded: string[] };
export type Command = { settings: Settings; request: Request };
