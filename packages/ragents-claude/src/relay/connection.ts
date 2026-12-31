import { connect, type Socket } from "node:net";
import { ControlChannel, type ClaudeConnection } from "../control-channel.ts";
import { ClaudeError } from "../errors.ts";
import { textFrom, type JsonObject } from "../json.ts";
import type { Joined } from "./protocol.ts";

const JOIN_TIMEOUT_MS = 10_000;

export interface RelayListener {
  readonly onMessage: (message: JsonObject) => void;
  readonly onExit: (description: string) => void;
}

/** Takes part in a session whose Claude Code an editor started through the relay. */
export class RelayConnection implements ClaudeConnection {
  readonly #channel: ControlChannel;
  readonly #joined = Promise.withResolvers<Joined>();
  readonly #ended = Promise.withResolvers<void>();
  #listener: RelayListener | undefined;
  /** What arrives before somebody listens. */
  #early: readonly JsonObject[] = [];
  #isEnded = false;

  private constructor(private readonly socket: Socket) {
    this.#channel = new ControlChannel((text) => socket.write(text), (message) => this.#receive(message));
    socket.setEncoding("utf8").on("data", (chunk: string) => this.#channel.receive(chunk)).on("error", () => {}).on("close", () => this.#end());
  }

  static async open(file: string): Promise<{ readonly connection: RelayConnection; readonly joined: Joined }> {
    const socket = connect(file);
    const connection = new RelayConnection(socket);
    const timer = setTimeout(() => socket.destroy(), JOIN_TIMEOUT_MS);
    try {
      return { connection, joined: await connection.#joined.promise };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Delivers everything since the join, in order. */
  listen(listener: RelayListener): void {
    this.#listener = listener;
    for (const message of this.#early) listener.onMessage(message);
    this.#early = [];
    if (this.#isEnded) listener.onExit("");
  }

  send(message: JsonObject): void {
    this.#channel.send(message);
  }

  request(request: JsonObject): Promise<JsonObject> {
    return this.#channel.request(request);
  }

  /** Leaves the session; Claude Code goes on in the editor. */
  stop(): Promise<void> {
    this.socket.destroy();
    return this.#ended.promise;
  }

  #receive(message: JsonObject): void {
    if (textFrom(message.type) === "relay_joined") this.#joined.resolve(message as unknown as Joined);
    else if (this.#listener) this.#listener.onMessage(message);
    else this.#early = [...this.#early, message];
  }

  #end(): void {
    const error = new ClaudeError("stopped", "The editor closed this session. Send the message again to continue it here.");
    this.#isEnded = true;
    this.#joined.reject(error);
    this.#joined.promise.catch(() => {});
    this.#listener?.onExit("");
    this.#channel.end(error);
    this.#ended.resolve();
  }
}
