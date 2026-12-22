import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentBackend } from "./backend.ts";
import { startAgentHost } from "./server.ts";

interface Endpoint {
  readonly port: number;
  readonly token: string;
}

export interface RunOptions {
  readonly backend: AgentBackend;
  /** Keeps the address, the generated token and earlier file states. */
  readonly dataDirectory: string;
  /** Without a port the last one is used again; 0 takes a free one. */
  readonly port?: number;
  /** Without a token a generated one is kept. */
  readonly token?: string;
}

export const portFrom = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535) throw new Error(`--port needs a port number, not ${value}.`);
  return port;
};

const readEndpoint = async (file: string): Promise<Partial<Endpoint>> => {
  const text = await readFile(file, "utf8").catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return undefined; throw cause; });
  if (text === undefined) return {};
  const { port, token } = JSON.parse(text) as Record<string, unknown>;
  if (!Number.isInteger(port) || typeof token !== "string") throw new Error(`${file} is not valid; delete it to get a new address and token.`);
  return { port: port as number, token };
};

const writeEndpoint = async (file: string, endpoint: Endpoint): Promise<void> => {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(endpoint)}\n`, { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
};

/** Serves the backend until the process is told to stop; one JSON line on stdout tells the address and the token. */
export const runAgentHost = async (options: RunOptions): Promise<void> => {
  const { backend, dataDirectory } = options;
  const stopped = Promise.withResolvers<void>();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => stopped.resolve());
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const file = path.join(dataDirectory, "endpoint.json");
  const known = await readEndpoint(file);
  const generated = known.token ?? randomBytes(32).toString("base64url");
  const token = options.token || generated;
  const server = await startAgentHost({ backend, dataDirectory, port: options.port ?? known.port ?? 0, token });
  try {
    await writeEndpoint(file, { port: server.port, token: generated });
    process.stdout.write(`${JSON.stringify({ url: server.url, token })}\n`);
    console.error(`== ${backend.title} agent host at ${server.url}`);
    await stopped.promise;
  } finally { await server.close(); }
};
