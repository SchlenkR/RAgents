import path from "node:path";
import type { JsonObject } from "../json.ts";

/** Longer paths do not fit into the address of a socket. */
export const SOCKET_PATH_LENGTH = 103;

export const relayFolder = (dataDirectory: string): string => path.join(dataDirectory, "relay");
/** Where the relay of an editor's Claude Code listens. */
export const relaySocket = (folder: string, pid: number): string => path.join(folder, `${pid}.sock`);
/** Where ragents-claude hears that an editor wants to continue a session. */
export const windowSocket = (folder: string): string => path.join(folder, "window.sock");

/** The first line that a relay sends: everything needed to continue from here. */
export interface Joined {
  readonly type: "relay_joined";
  /** From the first response of Claude Code, without its account data. */
  readonly capabilities: JsonObject;
  /** The messages of the newest turn, finished or not, without partial ones. */
  readonly turn: readonly JsonObject[];
  /** The end of the turn before, as an ISO timestamp. */
  readonly after: string;
  /** The requests that wait for an answer of the user. */
  readonly requests: readonly JsonObject[];
}

/** Tells the others what somebody answered to a request. */
export interface Answered {
  readonly type: "relay_answered";
  readonly request_id: string;
  readonly response: JsonObject;
}
