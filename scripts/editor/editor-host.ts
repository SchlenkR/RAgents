import path from "node:path";
import { MAX_CHAT_ATTACHMENT_BYTES, type ChatAttachment } from "@schlenkr/quassel/events";
import { coreContracts, type HostBootstrap } from "../../apps/server/src/api/contracts.ts";
import type { ListedSession } from "../../apps/server/src/chat-handler.ts";
import { distinctSettings, parseSetting, type ConfigurationSetting } from "../../apps/server/src/configuration-variables.ts";
import { modelStartOptionId, type StartOptionState } from "../../apps/server/src/plugin-support/start-options-contract.ts";
import { callerDirectory, type ProfileTarget } from "../../apps/server/src/profile-target.ts";
import { preparedRunInput } from "../../apps/server/src/run-preparation-input.ts";
import type { RpcClient } from "@ragents/rpc-client";
import { runContracts } from "../../packages/ragents/src/http/contracts.ts";
import { WORKSPACE_BINDING_OPTION_ID, storedWorkspaceBinding, type WorkspaceMachine } from "../../plugins/ragents.workspace/contract.ts";
import { defaultProfile, delay, ensureHost, hostClient, loadProfile } from "../agent/host.ts";
import { interruptPrimaryTurn } from "../agent/turn-control.ts";
import { EditorWorkspaces, localHostAddress, type EditorProtocol } from "./workspaces.ts";

export interface EditorHost {
  readonly target: ProfileTarget;
  readonly address: string;
  readonly rpc: RpcClient;
  readonly bootstrap: HostBootstrap;
  readonly workspaces: EditorWorkspaces;
}

const COMMAND_LIMIT = 20;
const TURN_START_TIMEOUT_MS = 15_000;

export interface EditorArguments {
  readonly profile: string;
  readonly dataDirectory?: string;
  readonly settings: readonly ConfigurationSetting[];
  /** The values of the command's own flags. */
  readonly values: ReadonlyMap<string, string>;
  readonly help: boolean;
}

/** The arguments of a command that serves an editor: profile, data folder, --set and the command's own flags. */
export const editorArguments = (argv: readonly string[], ownFlags: readonly string[], usage: string): EditorArguments => {
  const flags = ["--profile", "--data-dir", ...ownFlags];
  const values = new Map<string, string>();
  const settings: ConfigurationSetting[] = [];
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]!;
    if (flag === "--help" || flag === "help") return { profile: defaultProfile(), settings: [], values: new Map(), help: true };
    const value = argv[index + 1];
    if (flag === "--set") { settings.push(parseSetting(value)); continue; }
    if (!flags.includes(flag)) throw new Error(`Unknown argument: ${flag}\n${usage}`);
    if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value.`);
    if (values.has(flag)) throw new Error(`${flag} was given twice.`);
    values.set(flag, value);
  }
  const dataDirectory = values.get("--data-dir");
  return { profile: values.get("--profile") ?? defaultProfile(), settings: distinctSettings(settings, { DATA_DIR: dataDirectory }), values, help: false,
    ...dataDirectory ? { dataDirectory: path.resolve(callerDirectory(), dataDirectory) } : {} };
};

export const connectEditorHost = async (protocol: EditorProtocol, profile: string, settings: readonly ConfigurationSetting[]): Promise<EditorHost> => {
  const target = await loadProfile(profile);
  const address = await ensureHost(target, settings);
  const rpc = hostClient(address);
  try {
    const bootstrap = await rpc.call(coreContracts.plugins.bootstrap, {});
    return { target, address, rpc, bootstrap, workspaces: new EditorWorkspaces(protocol, address, !await localHostAddress(address), target.dataDirectory) };
  } catch (cause) { rpc.close(); throw cause; }
};

/** Chooses the editor's folder for a run that has not started yet. */
export const bindFolder = async ({ rpc, workspaces }: EditorHost, runId: string, folder: string): Promise<void> => {
  const binding = await workspaces.binding(folder);
  const options = await rpc.call(coreContracts.startOptions.list, { runId });
  if (!options.some(({ id }) => id === WORKSPACE_BINDING_OPTION_ID)) throw new Error(`The host profile needs ${WORKSPACE_BINDING_OPTION_ID} to bind the editor folder.`);
  await rpc.call(coreContracts.startOptions.select, { runId, optionId: WORKSPACE_BINDING_OPTION_ID, value: binding });
};

/** The existing folder a listed run works in; undefined for a folder of its own or one the other side's machine holds. */
export const boundFolder = (run: ListedSession, remote: boolean): { machine: WorkspaceMachine; path: string } | undefined => {
  const metadata = run.metadata?.["ragents.workspace"] as { binding?: unknown } | undefined;
  const binding = storedWorkspaceBinding(metadata?.binding);
  if (!binding || binding.folder === "fresh" || ("fresh" in binding.folder && binding.folder.fresh === true)) return undefined;
  return (binding.machine === "server") === remote ? undefined : { machine: binding.machine, path: binding.folder.path };
};

export const modelChoice = (options: readonly StartOptionState[]): { current: string; models: readonly string[] } | undefined => {
  const option = options.find(({ id }) => id === modelStartOptionId);
  if (!option || !option.selectable || option.locked) return undefined;
  const value = option.value as { model?: unknown };
  const presentation = option.presentation as { kind?: unknown; options?: unknown };
  if (typeof value.model !== "string" || presentation.kind !== "model" || !Array.isArray(presentation.options)
    || presentation.options.some((model) => typeof model !== "string")) throw new Error("The host's model start option is malformed.");
  return { current: value.model, models: presentation.options as string[] };
};

/** The skills an editor offers as commands; a long list would only bury them, so then there are none. */
export const commandSkills = (bootstrap: HostBootstrap): { name: string; description: string }[] => {
  const skills = bootstrap.startEntries.filter((entry) => entry.action === "skill" && entry.listed !== false);
  return skills.length <= COMMAND_LIMIT ? skills.map((entry) => ({ name: entry.id, description: entry.description })) : [];
};

/** What a message that starts with a skill command sends to the run. */
export const expandCommand = (bootstrap: HostBootstrap, text: string): { text: string; entry: string } | undefined => {
  const command = /^\/([^\s]+)(?:\s|$)/.exec(text);
  const skills = bootstrap.startEntries.filter((entry) => entry.action === "skill");
  const entry = skills.filter((entry) => entry.listed !== false).length <= COMMAND_LIMIT ? skills.find((entry) => entry.id === command?.[1]) : undefined;
  return entry && { entry: entry.id, text: preparedRunInput([], [entry.prompt, text.slice(command![0].length).trim()].filter(Boolean).join("\n\n"), undefined, entry.skill).text };
};

export const attachmentUrl = (address: string, attachment: ChatAttachment): URL => new URL(attachment.url, address);

export const downloadAttachment = async (address: string, attachment: ChatAttachment): Promise<Buffer> => {
  const url = attachmentUrl(address, attachment);
  if (url.origin !== new URL(address).origin || attachment.size > MAX_CHAT_ATTACHMENT_BYTES) throw new Error("The host returned an invalid chat attachment.");
  const response = await fetch(url, { headers: process.env.RAGENTS_TOKEN ? { authorization: `Bearer ${process.env.RAGENTS_TOKEN}` } : {},
    redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Chat attachment download failed with HTTP ${response.status}.`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_CHAT_ATTACHMENT_BYTES) throw new Error("The replayed chat attachment exceeds the attachment limit.");
  return Buffer.from(bytes);
};

/** Interrupts the primary actor's turn, also one that is only about to start; nothing happens without one. */
export const interruptStartedTurn = async (rpc: RpcClient, runId: string): Promise<void> => {
  const deadline = Date.now() + TURN_START_TIMEOUT_MS;
  for (;;) {
    const view = await rpc.call(runContracts.view, { runId });
    if (view?.actors.some((actor) => actor.id === view.primaryActorId && actor.kind !== "human" && actor.lifecycle.kind === "running")) {
      await interruptPrimaryTurn(rpc, runId);
      return;
    }
    if (!view || !view.inputs.some((input) => input.actorId === view.primaryActorId && input.lifecycle.kind === "pending")) return;
    if (Date.now() >= deadline) throw new Error("The queued prompt did not start in time to cancel it.");
    await delay(20);
  }
};
