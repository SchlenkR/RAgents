import { once } from "node:events";
import { rm } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { LineReader } from "../lines.ts";
import { parseObject, textFrom } from "../json.ts";
import { windowSocket } from "./protocol.ts";

const ANSWER_TIMEOUT_MS = 15_000;

export const firstLine = (socket: Socket): Promise<string | undefined> => new Promise((resolve) => {
  const lines = new LineReader();
  socket.setEncoding("utf8").on("data", (chunk: string) => {
    const [line] = lines.read(chunk);
    if (line !== undefined) resolve(line);
  }).on("error", () => resolve(undefined)).on("close", () => resolve(undefined));
});

/** Asks ragents-claude to end its own Claude Code for the session; true as well when it does not run. */
export const askForSession = async (folder: string, id: string): Promise<boolean> => {
  const socket = connect(windowSocket(folder));
  socket.setTimeout(ANSWER_TIMEOUT_MS, () => socket.destroy());
  socket.on("connect", () => socket.write(`${JSON.stringify({ session: id })}\n`));
  const answer = await firstLine(socket);
  socket.destroy();
  return parseObject(answer ?? "").free !== false;
};

const isAnswering = (file: string): Promise<boolean> => new Promise((resolve) => {
  const socket = connect(file, () => { socket.destroy(); resolve(true); });
  socket.on("error", () => resolve(false));
});

/** Answers askForSession; free ends the Claude Code of a session unless it is at work. */
export const answerEditors = async (folder: string, free: (id: string) => Promise<boolean>): Promise<Server> => {
  const file = windowSocket(folder);
  if (await isAnswering(file)) throw new Error(`Another ragents-claude already uses ${folder}. End it or choose another folder with --data-dir.`);
  await rm(file, { force: true });
  const server = createServer((socket) => {
    void firstLine(socket).then(async (line) => {
      const id = textFrom(parseObject(line ?? "").session);
      if (id !== undefined) socket.end(`${JSON.stringify({ free: await free(id) })}\n`);
      else socket.destroy();
    }).catch(() => socket.destroy());
  }).listen(file);
  await once(server, "listening");
  return server;
};
