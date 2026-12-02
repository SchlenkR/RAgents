import { coreContracts } from "@ragents/host/api/contracts";
import type { Message } from "@schlenkr/quassel/events";
import { refreshOnChange } from "../lib/refresh-on-change";
import { rpc } from "../rpc";

export interface ChatSuggestions {
  hiddenToolNames: readonly string[];
  read: (runId: string, signal: AbortSignal) => Promise<readonly string[]>;
}

const runs = new Map<string, ReturnType<typeof observe>>();
const pendingSends = new Map<string, number>();

function observe(runId: string, source: ChatSuggestions) {
  const listeners = new Set<() => void>();
  let suggestions: readonly string[] = [];
  let request: AbortController | undefined;
  let refresh: ReturnType<typeof refreshOnChange> | undefined;
  const publish = (next: readonly string[]) => {
    if (suggestions.length === next.length && suggestions.every((text, index) => text === next[index])) return;
    suggestions = next;
    for (const listener of listeners) listener();
  };
  const clear = () => {
    request?.abort();
    publish([]);
  };
  const load = async () => {
    if (pendingSends.has(runId)) return;
    const controller = new AbortController();
    request = controller;
    try {
      const next = await source.read(runId, controller.signal);
      if (!controller.signal.aborted) publish(next);
    } catch (error) {
      if (!controller.signal.aborted) {
        console.warn("Could not read chat suggestions", error);
        publish([]);
      }
    }
  };
  const disconnect = () => {
    refresh?.dispose();
    refresh = undefined;
    clear();
  };
  const unsubscribe = rpc.subscribe(coreContracts.channels.run, { runId }, () => {
    if (refresh) refresh.nudge();
    else refresh = refreshOnChange(load);
  }, disconnect);
  return {
    listeners, clear, get: () => suggestions, refresh: () => refresh?.refresh(),
    dispose: () => { unsubscribe(); disconnect(); },
  };
}

export function subscribeRunSuggestions(runId: string, source: ChatSuggestions | undefined, listener: () => void) {
  if (!source) return () => {};
  const run = runs.get(runId) ?? observe(runId, source);
  runs.set(runId, run);
  run.listeners.add(listener);
  return () => {
    if (run.listeners.delete(listener) && run.listeners.size === 0) {
      runs.delete(runId);
      run.dispose();
    }
  };
}

export const runSuggestions = (runId: string) => runs.get(runId)?.get();

export async function sendingRunMessage<T>(runId: string, send: () => Promise<T>): Promise<T> {
  pendingSends.set(runId, (pendingSends.get(runId) ?? 0) + 1);
  runs.get(runId)?.clear();
  try {
    return await send();
  } finally {
    const remaining = pendingSends.get(runId)! - 1;
    if (remaining > 0) pendingSends.set(runId, remaining);
    else {
      pendingSends.delete(runId);
      void runs.get(runId)?.refresh();
    }
  }
}

export const visibleChatMessages = (messages: Message[], source?: ChatSuggestions): Message[] =>
  source ? messages.filter((message) => !message.tool || !source.hiddenToolNames.includes(message.tool.name)) : messages;
