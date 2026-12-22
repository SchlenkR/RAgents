import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { ModelRuntime } from "@ragents/agent";
import { completionRequestModel } from "./plugin-support/model-completion.js";
import type { TitleModelSelection } from "./title-settings-contract.js";

/** Where a run keeps its title in its storage. */
export const TITLE_FILE = "title.json";

const MAX_PROMPT_CHARS = 4_000;
const MAX_TITLE_CHARS = 80;
/** Some models still think with reasoning off; the limit leaves them room before the title. */
const MAX_TOKENS = 2_048;
const TIMEOUT_MS = 30_000;

const instruction =
  "Summarize the following task as a list title: three to eight words, at most 80 characters, in the language of the task, "
  + "naming the concrete task and keeping its distinguishing technical terms. "
  + "Do not answer the task and do not carry it out. "
  + "Reply with the title line only, no quotation marks, no punctuation at the end.";

export interface TitleCompactor {
  titleFor(runId: string, prompt: string | undefined): Promise<string | undefined>;
  cancel(runId: string): Promise<void>;
  shutdown(): Promise<void>;
}

export interface TitleCompactorOptions {
  selection: () => TitleModelSelection | null;
  sessionsDir: string;
  /** The model runtime of the server, with the providers of the profile. */
  modelRuntime: () => Promise<ModelRuntime>;
  onError?: (error: unknown) => void;
  onTitle?: (runId: string, title: string) => void;
}

const cleanedTitle = (raw: string): string | undefined => {
  const line = raw.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)[0] ?? "";
  const title = line.replace(/^["'„“»«]+|["'„“»«.]+$/g, "").trim();
  if (!title) return undefined;
  return title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 3)}...` : title;
};

export const createTitleCompactor = (options: TitleCompactorOptions): TitleCompactor => {
  const cache = new Map<string, string>();
  const stored = new Map<string, Promise<string | undefined>>();
  const failed = new Map<string, string>();
  const running = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const cancelled = new Set<string>();
  let stopped = false;
  let runtime: Promise<ModelRuntime> | undefined;

  const modelRuntime = () => runtime ??= options.modelRuntime();

  const titleFile = (runId: string) => path.join(options.sessionsDir, runId, TITLE_FILE);

  const storedTitle = async (runId: string): Promise<string | undefined> => {
    try {
      const parsed = JSON.parse(await readFile(titleFile(runId), "utf8")) as { title?: unknown };
      if (typeof parsed.title !== "string" || !parsed.title.trim()) throw new Error(`The stored title for ${runId} is invalid.`);
      return parsed.title;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  };

  const compact = async (runId: string, prompt: string, selection: TitleModelSelection, signal: AbortSignal): Promise<void> => {
    const runtime = await modelRuntime();
    signal.throwIfAborted();
    const selected = runtime.getModel(selection.provider, selection.model);
    if (!selected) throw new Error(`The title model ${selection.provider}/${selection.model} is not configured.`);
    const model = completionRequestModel(selected);
    const completed = await runtime.completeSimple(model, {
      messages: [{ role: "user", content: `${instruction}\n\n<task>\n${prompt.slice(0, MAX_PROMPT_CHARS)}\n</task>`, timestamp: Date.now() }],
    }, { maxTokens: Math.min(MAX_TOKENS, model.maxTokens), temperature: 0, maxRetries: 0,
      timeoutMs: TIMEOUT_MS, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (completed.stopReason === "error" || completed.stopReason === "aborted")
      throw new Error(completed.errorMessage ?? `The compaction ended with ${completed.stopReason}.`);
    const text = completed.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
    const title = cleanedTitle(text);
    if (!title) throw new Error("The compaction returned no title.");
    signal.throwIfAborted();
    await mkdir(path.dirname(titleFile(runId)), { recursive: true });
    signal.throwIfAborted();
    await writeFile(titleFile(runId), `${JSON.stringify({ title }, null, 2)}\n`, "utf8");
    cache.set(runId, title);
    if (!signal.aborted) options.onTitle?.(runId, title);
  };

  return {
    async titleFor(runId, prompt) {
      if (stopped || cancelled.has(runId)) return undefined;
      const cached = cache.get(runId);
      if (cached) return cached;
      if (!stored.has(runId)) stored.set(runId, storedTitle(runId));
      const persisted = await stored.get(runId);
      if (persisted) {
        cache.set(runId, persisted);
        return persisted;
      }
      if (stopped || cancelled.has(runId) || !prompt?.trim() || running.has(runId)) return undefined;
      let selection: TitleModelSelection | null;
      try { selection = options.selection(); }
      catch (error) {
        const key = `invalid:${error instanceof Error ? error.message : String(error)}`;
        if (failed.get(runId) !== key) options.onError?.(error);
        failed.set(runId, key);
        return undefined;
      }
      const key = JSON.stringify(selection);
      if (!selection || failed.get(runId) === key) return undefined;
      const controller = new AbortController();
      const done = compact(runId, prompt, selection, controller.signal)
        .catch((error) => {
          if (controller.signal.aborted) return;
          failed.set(runId, key);
          options.onError?.(error);
        })
        .finally(() => running.delete(runId));
      running.set(runId, { controller, done });
      return undefined;
    },
    async cancel(runId) {
      cancelled.add(runId);
      const operation = running.get(runId);
      operation?.controller.abort();
      await operation?.done;
      cache.delete(runId);
      stored.delete(runId);
      failed.delete(runId);
    },
    async shutdown() {
      stopped = true;
      for (const operation of running.values()) operation.controller.abort();
      await Promise.all([...running.values()].map((operation) => operation.done));
    },
  };
};
