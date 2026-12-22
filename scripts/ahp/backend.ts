import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import path from "node:path";
import type { AgentBackend, BackendListener, Choice, Command, NewSession, OpenSession, SessionEvent, SessionInfo } from "@ragents/ahp";
import { RpcError } from "@ragents/rpc-client";
import { coreContracts } from "../../apps/server/src/api/contracts.ts";
import type { ListedSession } from "../../apps/server/src/chat-handler.ts";
import type { ConfigurationSetting } from "../../apps/server/src/configuration-variables.ts";
import { readPackageVersion } from "../../apps/server/src/host-version.ts";
import { workspaceContracts, type WorkspaceMachine } from "../../plugins/ragents.workspace/contract.ts";
import { ensureHost, LOGIN_REQUIRED } from "../agent/host.ts";
import { bindFolder, boundFolder, commandSkills, connectEditorHost, modelChoice, type EditorHost } from "../editor/editor-host.ts";
import { workspaceClientId } from "../workspace-client/run-workspace-client.ts";
import { RunChat } from "./run-chat.ts";

const FORBIDDEN = 403;

const isUnread = ({ revision = 0, seenRevision }: ListedSession): boolean => seenRevision === undefined || revision > seenRevision;

/** The client ids of one folder on one machine differ only in the prefix of the program that registered it. */
const folderKey = (clientId: string): string => clientId.replace(/^[a-z]+-/, "");

/** The runs of an RAgents server that work in a folder on this machine. */
export class RunBackend implements AgentBackend {
  readonly name = "ragents";
  readonly title = "RAgents";
  readonly description = "Agents, skills and plugins of your RAgents profile";
  readonly version = readPackageVersion();
  /** Start options are read per run; this one is never started. */
  readonly #modelProbe = randomUUID();
  #bindings: ReadonlyMap<string, { readonly machine: WorkspaceMachine; readonly path: string }> = new Map();

  constructor(readonly host: EditorHost) {}

  static async connect(profile: string, settings: readonly ConfigurationSetting[]): Promise<RunBackend> {
    try { return new RunBackend(await connectEditorHost("ahp", profile, settings)); }
    catch (cause) { throw cause instanceof RpcError && cause.status === 401 ? new Error(`${LOGIN_REQUIRED} ${cause.message}`) : cause; }
  }

  async #models(runId: string) {
    try { return modelChoice(await this.host.rpc.call(coreContracts.startOptions.list, { runId })); }
    catch (cause) { if (cause instanceof RpcError && cause.status === FORBIDDEN) return undefined; throw cause; }
  }

  async listModels(): Promise<readonly Choice[]> {
    const choice = await this.#models(this.#modelProbe);
    return choice ? [choice.current, ...choice.models.filter((model) => model !== choice.current)].map((model) => ({ id: model, title: model })) : [];
  }

  async listApprovalModes(): Promise<readonly Choice[]> { return []; }
  async listCommands(): Promise<readonly Command[]> { return commandSkills(this.host.bootstrap); }

  async listSessions(): Promise<readonly SessionInfo[]> {
    const { rpc, workspaces: { remote } } = this.host;
    const [runs, workstations] = await Promise.all([rpc.call(coreContracts.runs.list, {}), remote ? rpc.call(workspaceContracts.clients.list, {}) : []]);
    const own = new Set(workstations.filter((client) => client.hostname === hostname()).map(({ id }) => id));
    const here = runs.flatMap((run) => {
      const folder = boundFolder(run, remote);
      const isHere = folder && (folder.machine === "server" || own.has(folder.machine.client)
        || folderKey(folder.machine.client) === folderKey(workspaceClientId(hostname(), [folder.path])));
      return isHere ? [{ run, folder }] : [];
    });
    this.#bindings = new Map([...this.#bindings, ...here.map(({ run, folder }) => [run.id, folder] as const)]);
    return here.map(({ run, folder }) => ({
      id: run.id, title: run.title || path.basename(folder.path), folder: folder.path,
      activity: run.state === "running" || run.state === "waiting" ? run.state : "idle", unread: isUnread(run),
      createdAt: new Date(run.createdAt ?? run.updatedAt).toISOString(), modifiedAt: new Date(run.updatedAt).toISOString(),
    }));
  }

  /** Starts a stopped local host again; values from --set are in this process's environment by then. */
  async #ensureHost(): Promise<void> {
    const { target, address } = this.host;
    const current = await ensureHost(target, []);
    if (current !== address) throw new Error(`The RAgents host now runs at ${current}; restart ragents ahp.`);
  }

  async createSession({ id, folder }: NewSession): Promise<void> {
    await this.#ensureHost();
    await bindFolder(this.host, id, folder);
    this.#bindings = new Map([...this.#bindings, [id, { machine: this.host.workspaces.remote ? { client: this.host.workspaces.clientId(folder), label: "" } : "server", path: folder }]]);
  }

  /** A folder this process offered to the server earlier has to be offered again before the run can work in it. */
  async #offerFolder(runId: string): Promise<void> {
    const { workspaces } = this.host;
    const binding = this.#bindings.get(runId);
    if (binding && binding.machine !== "server" && binding.machine.client === workspaces.clientId(binding.path)) await workspaces.binding(binding.path);
  }

  async openSession(id: string, report: (event: SessionEvent) => void): Promise<OpenSession> {
    const folder = this.#bindings.get(id)?.path;
    if (!folder) throw new Error("The run is not bound to a folder on this machine.");
    void this.#offerFolder(id).catch((cause: unknown) => console.error(`The folder ${folder} could not be offered: ${cause instanceof Error ? cause.message : String(cause)}`));
    return RunChat.open({ host: this.host, runId: id, folder, report, currentModel: async () => (await this.#models(id))?.current,
      prepare: async () => { await this.#ensureHost(); await this.#offerFolder(id); } });
  }

  async deleteSession(id: string): Promise<void> { await this.host.rpc.call(coreContracts.runs.delete, { runId: id }); }

  async markRead(id: string): Promise<void> {
    const run = (await this.host.rpc.call(coreContracts.runs.list, {})).find((run) => run.id === id);
    if (run && isUnread(run)) await this.host.rpc.call(coreContracts.runs.markViewed, { runId: id, revision: run.revision ?? 0 });
  }

  watch(listener: BackendListener): () => void {
    const { rpc } = this.host;
    let lost = false;
    const releases = [
      rpc.subscribe(coreContracts.channels.runs, {}, () => listener.sessionsChanged(), () => undefined),
      rpc.onStatus((status) => {
        if (status.kind !== "retrying" && status.kind !== "unauthorized") return;
        lost = true;
        listener.connectionLost(status.kind === "unauthorized" ? LOGIN_REQUIRED : `The connection to RAgents was lost: ${status.message}`);
      }),
      rpc.onConnected(() => {
        if (!lost) return;
        lost = false;
        listener.connectionRestored();
      }),
    ];
    return () => { for (const release of releases) release(); };
  }

  async close(): Promise<void> {
    try { await this.host.workspaces.close(); } finally { this.host.rpc.close(); }
  }
}
