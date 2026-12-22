export interface Choice {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
}

export interface Command {
  readonly name: string;
  readonly description: string;
}

export type Activity = "running" | "waiting" | "idle" | "failed";

/** One session of the backend's list, whether this process or an earlier one started it. */
export interface SessionInfo {
  readonly id: string;
  readonly title: string;
  readonly folder: string;
  readonly activity: Activity;
  readonly unread: boolean;
  /** ISO timestamps; modifiedAt must not change when a session is only marked as read. */
  readonly createdAt: string;
  readonly modifiedAt: string;
}

export interface NewSession {
  readonly id: string;
  readonly folder: string;
  readonly approvalMode?: string;
}

export type PromptAttachment =
  | { readonly kind: "text"; readonly name: string; readonly text: string }
  | { readonly kind: "file"; readonly name: string; readonly path: string; readonly lines?: readonly [first: number, last: number] }
  | { readonly kind: "data"; readonly name: string; readonly mediaType: string; readonly data: Buffer };

export interface Prompt {
  /** The backend reports the message under this id once it has accepted it. */
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly PromptAttachment[];
  readonly model?: string;
}

/** An attachment of a past message; its content is read only when a client shows it. */
export interface MessageAttachment {
  readonly name: string;
  readonly mediaType: string;
  readonly read: () => Promise<Buffer>;
}

export interface Question {
  readonly title: string;
  readonly text: string;
  /** Without options the question takes free text only. */
  readonly options: readonly { readonly label: string; readonly description?: string }[];
  readonly multiple: boolean;
  readonly freeText: boolean;
}

/** The labels of the chosen options, or a free answer. */
export type Answer = { readonly selected: readonly string[] } | { readonly text: string };

export interface ApprovalChoice {
  readonly id: string;
  readonly title: string;
  readonly allows: boolean;
}

export interface ApprovalDecision {
  readonly allow: boolean;
  readonly choice?: string;
  readonly reason?: string;
}

export type ToolKind = "command" | "read" | "search" | "other";

export interface TodoItem {
  readonly text: string;
  readonly status: "pending" | "running" | "done";
}

/** The ISO time matters only between reset and ready; live events happen when they are reported. */
export type SessionEvent = { readonly at?: string } & (
  /** What follows up to ready is the whole conversation; a backend reports it when opening and again when it lost track. */
  | { readonly type: "reset" }
  | { readonly type: "ready" }
  | { readonly type: "settings"; readonly model?: string; readonly approvalMode?: string }
  /** Starts a turn, or waits as a pending message while one runs. */
  | { readonly type: "userMessage"; readonly id: string; readonly text: string; readonly attachments?: readonly MessageAttachment[] }
  /** The running turn takes up a message that waited. */
  | { readonly type: "messageTaken"; readonly id: string }
  /** The next waiting message starts its turn; with a text a turn starts that nobody sent a message for. */
  | { readonly type: "turnStarted"; readonly text?: string }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string }
  | { readonly type: "notice"; readonly text: string }
  /** The input is shown as given; for a command it is the command line. */
  | { readonly type: "toolStarted"; readonly id: string; readonly name: string; readonly title: string; readonly kind: ToolKind; readonly input: string }
  | { readonly type: "toolEnded"; readonly id: string; readonly ok: boolean; readonly output: string }
  /** A started tool call waits for the user; without choices the client offers allow and deny. */
  | { readonly type: "approvalRequested"; readonly toolId: string; readonly text?: string; readonly choices?: readonly ApprovalChoice[] }
  | { readonly type: "approvalClosed"; readonly toolId: string; readonly allowed: boolean }
  | { readonly type: "questionAsked"; readonly id: string; readonly questions: readonly Question[] }
  /** Also reported for an answer from here; without answers the question was dismissed. */
  | { readonly type: "questionClosed"; readonly id: string; readonly answers?: readonly Answer[] }
  | { readonly type: "todo"; readonly items: readonly TodoItem[] }
  | { readonly type: "turnEnded"; readonly outcome: "completed" | "cancelled" }
  | { readonly type: "turnEnded"; readonly outcome: "failed"; readonly error: string });

/** One open session; every call rejects with a readable error when it fails. */
export interface OpenSession {
  /** Sends a prompt, also into a running turn. */
  sendPrompt(prompt: Prompt): Promise<void>;
  /** Resolves after the end of the interrupted turn was reported. */
  cancel(): Promise<void>;
  answerQuestion(id: string, answers: readonly Answer[] | "dismissed"): Promise<void>;
  decideApproval(toolId: string, decision: ApprovalDecision): Promise<void>;
  setApprovalMode(mode: string): Promise<void>;
  close(): void;
}

export interface BackendListener {
  /** The session list, a title, a state or a read marker changed; the host reads the list again. */
  sessionsChanged(): void;
  connectionLost(reason: string): void;
  /** The connection is back; open sessions report themselves again from reset. */
  connectionRestored(): void;
}

/** What a coding agent provides to become an agent host. File changes are not reported; the host reads them from the session folder. */
export interface AgentBackend {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly version: string;
  /** Empty when the user has no choice; the first one is the client's default. */
  listModels(): Promise<readonly Choice[]>;
  /** Empty when the user has no choice; the first one is the default. The ids manual, assisted and allow-all get the client's own picker. */
  listApprovalModes(): Promise<readonly Choice[]>;
  listCommands(folder: string): Promise<readonly Command[]>;
  listSessions(): Promise<readonly SessionInfo[]>;
  /** Called with the first prompt; a session that never got one is unknown to the backend. */
  createSession(session: NewSession): Promise<void>;
  /** Opens a listed session, also one that an earlier process left; resolves after it reported everything from reset to ready. */
  openSession(id: string, report: (event: SessionEvent) => void): Promise<OpenSession>;
  deleteSession(id: string): Promise<void>;
  markRead(id: string): Promise<void>;
  watch(listener: BackendListener): () => void;
}
