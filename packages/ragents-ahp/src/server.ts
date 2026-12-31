import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { JsonRpcErrorCodes, type CommandMap, type DispatchActionParams, type UnsubscribeParams } from "@microsoft/agent-host-protocol";
import { WebSocketServer, type WebSocket } from "ws";
import type { AgentBackend } from "./backend.ts";
import { invalidParams, messageOf, ProtocolError } from "./error.ts";
import { AgentHost, unknownMethod, type Client } from "./host.ts";

const ALLOWED_ORIGIN = "vscode-file://vscode-app";
const MESSAGE_LIMIT_BYTES = 128 * 1024 * 1024;
const LOOPBACK = "127.0.0.1";
const TOKEN_PARAMETER = "tkn";

export interface AgentHostServerOptions {
  readonly backend: AgentBackend;
  /** For the record of earlier file states; nothing else is stored. */
  readonly dataDirectory: string;
  /** 0 takes a free port. */
  readonly port: number;
  readonly token: string;
}

export interface AgentHostServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

type Result<Method extends keyof CommandMap> = CommandMap[Method]["result"];

/** A result with a state comes as a function: subscribing, reading and sending then happen without an action in between. */
type Handlers = { readonly [Method in keyof CommandMap]?: (params: CommandMap[Method]["params"], client: Client) => Promise<Result<Method> | (() => Result<Method>)> };

const handlersOf = (host: AgentHost, versions: Map<string, string>): Handlers => ({
  ping: async () => null,
  initialize: async (params, client) => {
    if (client.version) throw invalidParams("The connection is already initialized.");
    if (typeof params.clientId !== "string" || !params.clientId) throw invalidParams("The client needs an id.");
    const result = await host.initialize(client, params);
    versions.set(params.clientId, client.version!);
    return result;
  },
  reconnect: (params, client) => host.reconnect(client, params, versions.get(params.clientId)),
  subscribe: ({ channel }, client) => host.subscribe(client, channel),
  listSessions: () => host.listSessions(),
  createSession: (params) => host.createSession(params),
  disposeSession: (params) => host.disposeSession(params),
  createTerminal: (params) => host.createTerminal(params),
  disposeTerminal: (params) => host.disposeTerminal(params),
  fetchTurns: (params) => host.fetchTurns(params),
  resolveSessionConfig: async (params) => host.resolveConfig(params),
  sessionConfigCompletions: async () => ({ items: [] }),
  completions: (params) => host.completions(params),
  createResourceWatch: (params) => host.createWatch(params),
  resourceRead: (params) => host.files.read(params),
  resourceList: ({ uri }) => host.files.list(uri),
  resourceResolve: (params) => host.files.resolve(params),
  resourceWrite: async (params) => { await host.files.write(params); return {}; },
  resourceMkdir: async ({ uri }) => { await host.files.makeDirectory(uri); return {}; },
  resourceDelete: async (params) => { await host.files.delete(params); return {}; },
  resourceMove: async (params) => { await host.files.move(params); return {}; },
  resourceCopy: async (params) => { await host.files.copy(params); return {}; },
});

const isAllowed = (request: IncomingMessage, token: string): boolean => {
  const given = Buffer.from(URL.parse(request.url ?? "/", `http://${LOOPBACK}`)?.searchParams.get(TOKEN_PARAMETER) ?? "");
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const serve = (socket: WebSocket, host: AgentHost, handlers: Handlers): void => {
  const send = (message: object): void => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ jsonrpc: "2.0", ...message })); };
  const client: Client = { id: undefined, version: undefined, channels: new Set(), notify: (method, params) => send({ method, params }) };
  host.connect(client);
  const answer = async (id: unknown, method: string, params: unknown): Promise<void> => {
    try {
      const handler = Object.hasOwn(handlers, method) ? handlers[method as keyof CommandMap] as ((params: unknown, client: Client) => Promise<unknown>) : undefined;
      if (!handler) throw unknownMethod(method);
      if (!client.version && !["ping", "initialize", "reconnect"].includes(method)) throw new ProtocolError(JsonRpcErrorCodes.InvalidRequest, "Initialize the connection first.");
      if (!isRecord(params) || typeof params.channel !== "string") throw invalidParams("The parameters need a channel.");
      const result = await handler(params, client);
      send({ id, result: typeof result === "function" ? result() : result });
    } catch (cause) {
      const known = cause instanceof ProtocolError ? cause : new ProtocolError(JsonRpcErrorCodes.InternalError, messageOf(cause));
      send({ id, error: { code: known.code, message: known.message, ...known.data === undefined ? {} : { data: known.data } } });
    }
  };
  socket.on("message", (data) => {
    let message: unknown;
    try { message = JSON.parse(data.toString()); } catch { send({ id: null, error: { code: JsonRpcErrorCodes.ParseError, message: "The message is not JSON." } }); return; }
    if (!isRecord(message) || typeof message.method !== "string") return;
    if (message.id !== undefined) { void answer(message.id, message.method, message.params); return; }
    if (!client.version || !isRecord(message.params) || typeof message.params.channel !== "string") return;
    if (message.method === "dispatchAction" && isRecord(message.params.action)) host.dispatch(client, message.params as unknown as DispatchActionParams);
    if (message.method === "unsubscribe") host.unsubscribe(client, (message.params as unknown as UnsubscribeParams).channel);
  });
  socket.on("error", (cause) => console.error(`Client connection failed: ${messageOf(cause)}`));
  socket.on("close", () => host.disconnect(client));
};

/** Serves the backend's sessions on this machine only; every connection needs the token as the query parameter tkn. */
export const startAgentHost = async (options: AgentHostServerOptions): Promise<AgentHostServer> => {
  if (options.token.length < 16) throw new Error("The connection token needs at least 16 characters.");
  const host = new AgentHost(options.backend, options.dataDirectory);
  const handlers = handlersOf(host, new Map());
  const http = createServer((_request, response) => { response.writeHead(426).end(); });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MESSAGE_LIMIT_BYTES });
  http.on("upgrade", (request, socket, head) => {
    socket.on("error", () => undefined);
    const refused = request.headers.origin !== undefined && request.headers.origin !== ALLOWED_ORIGIN ? "403 Forbidden" : isAllowed(request, options.token) ? undefined : "401 Unauthorized";
    if (refused) { socket.end(`HTTP/1.1 ${refused}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return; }
    sockets.handleUpgrade(request, socket, head, (client) => serve(client, host, handlers));
  });
  await host.start();
  const listening = Promise.withResolvers<void>();
  http.once("error", listening.reject);
  http.listen(options.port, LOOPBACK, () => listening.resolve());
  try { await listening.promise; } catch (cause) { await host.close(); throw cause; }
  const { port } = http.address() as AddressInfo;
  return {
    url: `ws://${LOOPBACK}:${port}`, port,
    close: async () => {
      const quiet = host.close();
      for (const client of sockets.clients) client.close(1001);
      const closed = new Promise<void>((resolve) => http.close(() => resolve()));
      setTimeout(() => { for (const client of sockets.clients) client.terminate(); }, 1_000).unref();
      await Promise.all([closed, quiet]);
    },
  };
};
