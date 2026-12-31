import type { AgentBackend, Answer, ApprovalDecision, BackendListener, NewSession, OpenSession, Prompt, SessionEvent, SessionInfo } from "../src/index.ts";

const TIME = "2026-01-01T10:00:00.000Z";

/** An agent whose sessions the test plays; what the host asked of it is recorded in calls. */
export class FakeBackend implements AgentBackend {
  readonly name = "example-agent";
  readonly title = "Example Agent";
  readonly description = "An agent for tests";
  readonly version = "1.0.0";
  readonly calls: unknown[][] = [];
  readonly stored = new Map<string, SessionInfo>();
  readonly history = new Map<string, readonly SessionEvent[]>();
  readonly prompts: Prompt[] = [];
  readonly #reports = new Map<string, (event: SessionEvent) => void>();
  listener: BackendListener | undefined;
  failure: string | undefined;
  opening: Promise<void> | undefined;
  sending: Promise<void> | undefined;

  store(id: string, folder: string, info: Partial<SessionInfo> = {}, history: readonly SessionEvent[] = []): void {
    this.stored.set(id, { id, folder, title: `Session ${id}`, activity: "idle", unread: false, createdAt: TIME, modifiedAt: TIME, ...info });
    this.history.set(id, history);
    this.listener?.sessionsChanged();
  }

  report(id: string, ...events: readonly SessionEvent[]): void { for (const event of events) this.#reports.get(id)!(event); }
  isOpen(id: string): boolean { return this.#reports.has(id); }

  async listModels() { return [{ id: "fast", title: "Fast" }, { id: "deep", title: "Deep" }]; }
  async listApprovalModes() { return [{ id: "manual", title: "Ask" }, { id: "allow-all", title: "Allow all" }]; }
  async listCommands(folder: string) { return [{ name: "review", description: `Review ${folder}` }, { name: "release", description: "Prepare a release" }]; }
  async listSessions() { return [...this.stored.values()]; }

  async createSession(session: NewSession): Promise<void> {
    this.calls.push(["create", session]);
    if (this.failure) throw new Error(this.failure);
    this.store(session.id, session.folder, { title: "New task" });
  }

  async openSession(id: string, report: (event: SessionEvent) => void): Promise<OpenSession> {
    this.calls.push(["open", id]);
    await this.opening;
    this.#reports.set(id, report);
    for (const event of [{ type: "reset" }, { type: "settings", model: "deep", approvalMode: "manual" }, ...this.history.get(id)!, { type: "ready" }] as const) report(event);
    return {
      sendPrompt: async (prompt) => {
        this.calls.push(["prompt", id, prompt.text]);
        if (this.failure) throw new Error(this.failure);
        this.prompts.push(prompt);
        await this.sending;
        report({ type: "userMessage", id: prompt.id, text: prompt.text });
      },
      cancel: async () => { this.calls.push(["cancel", id]); report({ type: "turnEnded", outcome: "cancelled" }); },
      answerQuestion: async (question, answers: readonly Answer[] | "dismissed") => {
        this.calls.push(["answer", question, answers]);
        report({ type: "questionClosed", id: question, ...answers === "dismissed" ? {} : { answers } });
      },
      decideApproval: async (tool, decision: ApprovalDecision) => { this.calls.push(["decide", tool, decision]); },
      setApprovalMode: async (mode) => { this.calls.push(["mode", mode]); },
      close: () => { this.#reports.delete(id); },
    };
  }

  async deleteSession(id: string): Promise<void> { this.calls.push(["delete", id]); this.stored.delete(id); }
  async markRead(id: string): Promise<void> { this.calls.push(["read", id]); this.store(id, this.stored.get(id)!.folder, { ...this.stored.get(id), unread: false }, this.history.get(id)); }
  watch(listener: BackendListener): () => void { this.listener = listener; return () => { this.listener = undefined; }; }
}
