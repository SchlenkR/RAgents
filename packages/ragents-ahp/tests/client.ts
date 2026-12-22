import { AhpClient } from "@microsoft/agent-host-protocol/client";
import { WebSocketTransport } from "@microsoft/agent-host-protocol/ws";
import { changesetReducer, chatReducer, rootReducer, sessionReducer, terminalReducer, SUPPORTED_PROTOCOL_VERSIONS, type ActionEnvelope, type ChangesetState, type ChatState, type ReconnectResult,
  type ResponsePart, type RootState, type SessionState, type Snapshot, type StateAction } from "@microsoft/agent-host-protocol";

export const ROOT = "ahp-root://";
export const sessionUri = (id: string): string => `ahp-session:/${id}`;
export const chatUri = (id: string): string => `ahp-chat:/${id}`;

export const until = async <T>(read: () => T | undefined | false | null, what: string, timeoutMs = 20_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const reduce = (channel: string, state: Snapshot["state"], action: StateAction): Snapshot["state"] => {
  const reducer = (channel === ROOT ? rootReducer : channel.includes("/changeset/") ? changesetReducer : channel.startsWith("ahp-chat:") ? chatReducer
    : channel.startsWith("ahp-terminal:") ? terminalReducer : channel.startsWith("ahp-session:") ? sessionReducer : (value: unknown) => value) as (state: unknown, action: unknown) => Snapshot["state"];
  return reducer(state, action);
};

/** The protocol package's own client, keeping the state of its subscriptions with the package's reducers. */
export class TestClient {
  readonly states = new Map<string, Snapshot["state"]>();
  readonly envelopes: ActionEnvelope[] = [];
  readonly notifications: { readonly type: string; readonly params: Record<string, unknown> }[] = [];
  #sequence = 0;

  private constructor(readonly client: AhpClient, readonly id: string) { void this.#listen(); }

  static async open(url: string, token: string, id: string): Promise<TestClient> {
    const client = new AhpClient(await WebSocketTransport.connect(`${url}?tkn=${token}`), { requestTimeoutMs: 30_000 });
    client.connect();
    return new TestClient(client, id);
  }

  static async connect(url: string, token: string, id = "client-1"): Promise<TestClient> {
    const client = await TestClient.open(url, token, id);
    const { snapshots } = await client.client.initialize({ clientId: id, protocolVersions: SUPPORTED_PROTOCOL_VERSIONS, initialSubscriptions: [ROOT] });
    client.#take(snapshots);
    return client;
  }

  get sequence(): number { return this.#sequence; }

  async #listen(): Promise<void> {
    for await (const { event } of this.client.events()) {
      if (event.type !== "action") { this.notifications.push(event as unknown as TestClient["notifications"][number]); continue; }
      this.#apply(event.params);
    }
  }

  #apply(envelope: ActionEnvelope): void {
    if (envelope.serverSeq <= this.#sequence) throw new Error(`Action ${envelope.serverSeq} came after ${this.#sequence}`);
    this.#sequence = envelope.serverSeq;
    this.envelopes.push(envelope);
    const state = this.states.get(envelope.channel);
    if (state && envelope.rejectionReason === undefined) this.states.set(envelope.channel, reduce(envelope.channel, state, envelope.action));
  }

  #take(snapshots: readonly Snapshot[]): void {
    for (const { resource, state, fromSeq } of snapshots) {
      this.states.set(resource, state);
      this.#sequence = Math.max(this.#sequence, fromSeq);
    }
  }

  async subscribe(channel: string): Promise<void> {
    const { result } = await this.client.subscribe(channel);
    this.#take([result.snapshot!]);
  }

  /** Subscribes to the session and its chat. */
  async openSession(id: string): Promise<void> {
    await this.subscribe(sessionUri(id));
    await this.subscribe(chatUri(id));
  }

  async reconnect(previous: TestClient): Promise<ReconnectResult> {
    const result = await this.client.reconnect({ clientId: this.id, lastSeenServerSeq: previous.sequence, subscriptions: [...previous.states.keys()] });
    if (result.type === "snapshot") { this.#take(result.snapshots); return result; }
    for (const [channel, state] of previous.states) this.states.set(channel, state);
    result.actions.forEach((envelope) => this.#apply(envelope));
    return result;
  }

  root(): RootState { return this.states.get(ROOT) as RootState; }
  session(id: string): SessionState { return this.states.get(sessionUri(id)) as SessionState; }
  chat(id: string): ChatState { return this.states.get(chatUri(id)) as ChatState; }
  changes(id: string, kind = "session"): ChangesetState { return this.states.get(`${sessionUri(id)}/changeset/${kind}`) as ChangesetState; }
  parts(id: string): readonly ResponsePart[] { const { activeTurn, turns } = this.chat(id); return (activeTurn ?? turns.at(-1))?.responseParts ?? []; }

  createSession(id: string, folder: string, config?: Record<string, unknown>): Promise<null> {
    return this.client.request("createSession", { channel: sessionUri(id), workingDirectories: [new URL(`file://${encodeURI(folder)}`).href], ...config ? { config } : {} });
  }

  dispatch(channel: string, action: Record<string, unknown>): number { return this.client.dispatch(channel, action as unknown as StateAction).clientSeq; }

  /** Dispatches and waits for the host's answer to it; returns the reason of a rejection. */
  async send(channel: string, action: Record<string, unknown>): Promise<string | undefined> {
    const sequence = this.dispatch(channel, action);
    return (await until(() => this.envelopes.find(({ origin }) => origin?.clientId === this.id && origin.clientSeq === sequence), `the echo of ${String(action.type)}`)).rejectionReason;
  }

  prompt(id: string, turnId: string, text: string, message: Record<string, unknown> = {}): Promise<string | undefined> {
    return this.send(chatUri(id), { type: "chat/turnStarted", turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: "user" }, ...message } });
  }

  close(): Promise<void> { return this.client.shutdown(); }
}

export const partText = (part: ResponsePart): string => part.kind === "markdown" || part.kind === "reasoning" ? part.content
  : part.kind === "systemNotification" ? typeof part.content === "string" ? part.content : part.content.markdown
  : part.kind === "toolCall" ? `${part.toolCall.toolName}:${part.toolCall.status}` : part.kind;
