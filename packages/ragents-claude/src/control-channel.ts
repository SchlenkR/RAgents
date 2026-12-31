import { ClaudeError } from "./errors.ts";
import { objectFrom, parseObject, textFrom, type JsonObject } from "./json.ts";
import { LineReader } from "./lines.ts";

/** A way to talk to a running Claude Code. */
export interface ClaudeConnection {
  send(message: JsonObject): void;
  request(request: JsonObject): Promise<JsonObject>;
  /** Resolves after the end was reported. */
  stop(): Promise<void>;
}

interface Waiter {
  readonly resolve: (response: JsonObject) => void;
  readonly reject: (error: ClaudeError) => void;
}

/** JSON lines in both directions and the control requests among them. */
export class ControlChannel {
  readonly #waiters = new Map<string, Waiter>();
  readonly #lines = new LineReader();
  #requests = 0;

  constructor(private readonly write: (text: string) => void, private readonly onMessage: (message: JsonObject) => void) {}

  send(message: JsonObject): void {
    this.write(`${JSON.stringify(message)}\n`);
  }

  request(request: JsonObject): Promise<JsonObject> {
    this.#requests += 1;
    const id = `request-${this.#requests}`;
    return new Promise((resolve, reject) => {
      this.#waiters.set(id, { resolve, reject });
      this.send({ type: "control_request", request_id: id, request });
    });
  }

  receive(chunk: string): void {
    for (const line of this.#lines.read(chunk)) {
      const message = parseObject(line);
      if (message.type === "control_response") this.#answer(objectFrom(message.response));
      else this.onMessage(message);
    }
  }

  /** Nothing follows; open requests fail with the reason. */
  end(error: ClaudeError): void {
    for (const waiter of this.#waiters.values()) waiter.reject(error);
    this.#waiters.clear();
  }

  #answer(response: JsonObject): void {
    const id = textFrom(response.request_id) ?? "";
    const waiter = this.#waiters.get(id);
    this.#waiters.delete(id);
    if (response.subtype === "success") waiter?.resolve(objectFrom(response.response));
    else waiter?.reject(new ClaudeError("refused", textFrom(response.error) ?? "Claude Code refused the request without a reason."));
  }
}
