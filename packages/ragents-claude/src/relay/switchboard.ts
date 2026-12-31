import { objectFrom, parseObject, textFrom, type JsonObject } from "../json.ts";
import type { Answered, Joined } from "./protocol.ts";

/** Image data would fill the memory and is not shown. */
const IMAGE_DATA = /("type":"base64","media_type":"[^"]*","data":|"base64":)"[^"]*"/g;
const KEPT = new Set<unknown>(["system", "assistant", "user", "result"]);
/** The rest belongs to the editor, such as its tools and hooks. */
const SHARED_REQUESTS = new Set<unknown>(["interrupt", "set_model", "set_permission_mode"]);
const JOINED_ID = /^joined-\d+:/;

type Send = (line: string) => void;

export interface Ends {
  readonly claude: Send;
  readonly editor: Send;
  /** Claude Code answered the editor's first request; from now on others can join. */
  readonly onReady: () => void;
}

/** Passes the lines between an editor and its Claude Code and lets others take part in the same session. */
export class Switchboard {
  readonly #ends: Ends;
  readonly #joined = new Map<string, Send>();
  readonly #open = new Map<string, string>();
  readonly #answered = new Set<string>();
  #joins = 0;
  #initializeId: string | undefined;
  #capabilities: JsonObject = {};
  #turn: readonly string[] = [];
  #after = new Date().toISOString();
  #lastEnd = this.#after;
  #isIdle = true;
  /** A message that starts a turn, until Claude Code confirms it; that takes a moment. */
  #sent: { readonly id: unknown; readonly line: string } | undefined;

  constructor(ends: Ends) {
    this.#ends = ends;
  }

  fromEditor(line: string): void {
    const message = parseObject(line);
    if (message.type === "control_request" && objectFrom(message.request).subtype === "initialize") this.#initializeId = textFrom(message.request_id);
    if (message.type === "control_response") {
      const { id, response } = answerFrom(message);
      // Somebody else was faster; Claude Code takes one answer.
      if (this.#answered.delete(id)) return;
      if (this.#open.delete(id)) this.#share(answeredLine(id, response));
    }
    if (message.type === "user") this.#announce(message);
    this.#ends.claude(line);
  }

  fromClaude(line: string): void {
    const message = parseObject(line);
    if (message.type === "control_response") {
      this.#pass(line, message);
      return;
    }
    this.#ends.editor(line);
    if (message.type === "control_request") {
      if (objectFrom(message.request).subtype !== "can_use_tool") return;
      this.#open.set(textFrom(message.request_id) ?? "", line);
    } else if (message.type === "control_cancel_request") {
      this.#open.delete(textFrom(message.request_id) ?? "");
    } else {
      this.#keep(line, message);
    }
    this.#share(line);
  }

  /** The newcomer first gets a Joined, then every line that concerns it. */
  join(send: Send): { readonly receive: Send; readonly leave: () => void } {
    this.#joins += 1;
    const prefix = `joined-${this.#joins}:`;
    const joined = { type: "relay_joined", capabilities: this.#capabilities, after: this.#after } satisfies Omit<Joined, "turn" | "requests">;
    send(`${JSON.stringify(joined).slice(0, -1)},"turn":[${[...this.#turn, ...this.#sent ? [this.#sent.line] : []].join(",")}],"requests":[${[...this.#open.values()].join(",")}]}`);
    this.#joined.set(prefix, send);
    return { receive: (line) => this.#fromJoined(prefix, line), leave: () => { this.#joined.delete(prefix); } };
  }

  #fromJoined(prefix: string, line: string): void {
    const message = parseObject(line);
    if (message.type === "user") {
      this.#announce(message, prefix);
      this.#ends.claude(line);
    }
    if (message.type === "control_request") this.#request(prefix, message);
    if (message.type === "control_response") {
      const { id, response } = answerFrom(message);
      if (!this.#open.delete(id)) return;
      this.#answered.add(id);
      this.#ends.claude(line);
      this.#ends.editor(JSON.stringify({ type: "control_cancel_request", request_id: id }));
      this.#share(answeredLine(id, response), prefix);
    }
  }

  /** The others see the message at once instead of taking the session for idle. */
  #announce(message: JsonObject, except?: string): void {
    if (!this.#isIdle) return;
    this.#isIdle = false;
    this.#sent = { id: message.uuid, line: JSON.stringify({ ...message, isReplay: true }).replace(IMAGE_DATA, '$1""') };
    this.#share(this.#sent.line, except);
  }

  #request(prefix: string, message: JsonObject): void {
    const id = textFrom(message.request_id) ?? "";
    if (SHARED_REQUESTS.has(objectFrom(message.request).subtype)) {
      this.#ends.claude(JSON.stringify({ ...message, request_id: `${prefix}${id}` }));
      return;
    }
    this.#joined.get(prefix)?.(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: id, error: "Only the editor can do this." } }));
  }

  #pass(line: string, message: JsonObject): void {
    const response = objectFrom(message.response);
    const id = textFrom(response.request_id) ?? "";
    const [prefix] = JOINED_ID.exec(id) ?? [];
    if (prefix !== undefined) {
      this.#joined.get(prefix)?.(JSON.stringify({ ...message, response: { ...response, request_id: id.slice(prefix.length) } }));
      return;
    }
    this.#ends.editor(line);
    if (id !== this.#initializeId || response.subtype !== "success") return;
    const { claude_code_version, current_permission_mode, models, commands } = objectFrom(response.response);
    this.#capabilities = { claude_code_version, current_permission_mode, models, commands };
    this.#initializeId = undefined;
    this.#ends.onReady();
  }

  #keep(line: string, message: JsonObject): void {
    if (!KEPT.has(message.type)) return;
    if (message.type === "system" && message.permissionMode !== undefined && message.permissionMode !== null) {
      this.#capabilities = { ...this.#capabilities, current_permission_mode: message.permissionMode };
    }
    if (message.uuid === this.#sent?.id) this.#sent = undefined;
    const kept = line.replace(IMAGE_DATA, '$1""');
    if (message.type === "system" && message.subtype === "init") {
      this.#turn = [kept];
      this.#after = this.#lastEnd;
      this.#isIdle = false;
    } else if (this.#turn.length > 0) {
      this.#turn = [...this.#turn, kept];
    }
    if (message.type === "result") {
      this.#lastEnd = new Date().toISOString();
      this.#isIdle = true;
      this.#sent = undefined;
    }
  }

  #share(line: string, except?: string): void {
    for (const [prefix, send] of this.#joined) if (prefix !== except) send(line);
  }
}

const answerFrom = (message: JsonObject): { readonly id: string; readonly response: JsonObject } => {
  const answer = objectFrom(message.response);
  return { id: textFrom(answer.request_id) ?? "", response: objectFrom(answer.response) };
};

const answeredLine = (id: string, response: JsonObject): string =>
  JSON.stringify({ type: "relay_answered", request_id: id, response } satisfies Answered);
