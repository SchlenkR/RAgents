import { randomUUID, createHash } from "node:crypto";
import type { AgentContribution, JsonValue, Orchestration, PromptRenderContext } from "@ragents/engine";
import { id, type Delivery } from "../contract.js";
import { accesses, snippetAccesses } from "./access.js";
import type { Send } from "./tools.js";

type Turn = NonNullable<PromptRenderContext["turn"]>;
type Snapshot = { turnId: string } & Omit<Delivery, "report">;
type AccessState = { revision: number; checkpoint: string | null; seen: string[] };
const promptId = id + ".prompt";

function journal(runtime: Orchestration, runId: string) {
  function read<T>(pluginId: string, actorId?: string) {
    return runtime.select(runId, (state) => [...state.pluginStates.values()].find((item) =>
      item.pluginId === pluginId && (item.scope.kind === "run" ? !actorId : actorId === item.scope.actorId))?.state as T | undefined);
  }
  function write(pluginId: string, state: JsonValue, actorId?: string) {
    const owner = runtime.select(runId, (run) => run.ownerId);
    runtime.replacePluginState({ actorId: owner, commandId: id + ":" + randomUUID() }, runId,
      { pluginId, scope: actorId ? { kind: "actor", actorId } : { kind: "run" }, state });
  }
  function report({ report, text }: Delivery, access?: AccessState & { actorId: string }) {
    const digest = createHash("sha256").update(text).digest("hex");
    const state = { ...report, digest, ...access };
    if (!access && JSON.stringify(read(id)) === JSON.stringify(state)) return;
    write(id, state, access?.actorId);
    console.log(`${id} ${runId} ${access ? "access" : "start"}: ${report.total} characters`);
  }
  return { read, write, report };
}

export function instructionsFor(runtime: Orchestration, { runId, actorId, turnId }: Turn) {
  const snapshot = journal(runtime, runId).read<Snapshot>(promptId, actorId);
  if (snapshot?.turnId !== turnId) throw new Error("Missing project context snapshot for the current turn.");
  return snapshot.text.slice(0, snapshot.instructionChars);
}

export async function preload(runtime: Orchestration, send: Send, { runId, actorId, turnId }: Turn) {
  const state = journal(runtime, runId);
  const previous = state.read<Snapshot>(promptId, actorId);
  if (previous?.turnId === turnId) return previous.text;
  const delivery = await send(runId, { kind: "start" }) as Delivery;
  const { text, instructionChars, loaded } = delivery;
  state.write(promptId, { turnId, text, instructionChars, loaded }, actorId);
  state.report(delivery);
  return text;
}

export const fileAccess = (runtime: () => Orchestration, send: Send): AgentContribution => ({
  id,
  async afterToolCall({ runId, agentId }, outcome, call) {
    if (outcome.isError) return;
    const files = outcome.toolName === "typescript_eval" && outcome.toolCallId
      ? snippetAccesses(runtime().recentEvents(runId), agentId, outcome.toolCallId)
      : accesses(outcome.toolName, outcome.args);
    if (!files.length) return;
    const state = journal(runtime(), runId);
    const start = state.read<Snapshot>(promptId, agentId);
    const checkpoint = runtime().modelContext(runId, agentId).entries.findLast((entry) => entry.kind === "compaction")?.id ?? null;
    const current = () => state.read<AccessState>(id, agentId);
    for (;;) {
      const previous = current();
      const seen = previous?.checkpoint === checkpoint ? previous.seen : [];
      const delivery = await send(runId, { kind: "access", files, seen: [...start?.loaded ?? [], ...seen] }, call.signal) as Delivery;
      call.signal?.throwIfAborted();
      if (!delivery.text) return;
      if (current()?.revision !== previous?.revision) continue;
      state.report(delivery, { revision: (previous?.revision ?? 0) + 1, actorId: agentId, checkpoint, seen: [...seen, ...delivery.loaded] });
      return { content: [...outcome.content, { type: "text", text: delivery.text }] };
    }
  },
});
