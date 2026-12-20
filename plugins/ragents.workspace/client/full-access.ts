import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DomainError } from "../../../packages/ragents/src/runtime/domain-error";
import type { WorkspaceAccessLevel } from "../contract";

export type FullAccessPolicy = "ask" | "allow" | "deny";

/** The levels that use this account's own rights and therefore need the workstation's consent. */
export type UnrestrictedLevel = Exclude<WorkspaceAccessLevel, "strict">;

export interface FullAccessRun {
  readonly runId: string;
  readonly name: string;
  readonly level: UnrestrictedLevel;
}

export interface FullAccessOptions {
  readonly fullAccess?: () => FullAccessPolicy;
  readonly confirmFullAccess?: (run: FullAccessRun) => Promise<boolean>;
}

const refused = (level: UnrestrictedLevel): DomainError => new DomainError("workspace-full-access-refused",
  `This workstation has not allowed ${level} access. Switch the run back to Strict, confirm ${level} access in VS Code `
    + "(ragents.workstation.fullAccess), or start the headless workstation with --allow-full-access.", 403);

/** A consent to full access covers auto access too, not the other way round. */
const CONFIRMED: Readonly<Record<string, readonly UnrestrictedLevel[]>> = { "confirmed\n": ["auto", "full"], "auto\n": ["auto"] };

export class FullAccessConfirmations {
  readonly #pending = new Map<string, Promise<void>>();
  readonly #revisions = new Map<string, number>();

  constructor(
    private readonly runsDirectory: string,
    private readonly origin: string,
    private readonly options: FullAccessOptions,
  ) {}

  async confirmedRuns(): Promise<readonly string[]> {
    try {
      return (await readdir(this.#directory())).flatMap((name) => {
        const match = /^([A-Za-z0-9_-]{1,64})\.txt$/.exec(name);
        return match ? [match[1]!] : [];
      }).sort();
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw cause;
    }
  }

  async accept(run: FullAccessRun): Promise<void> {
    const policy = this.options.fullAccess?.() ?? "ask";
    if (policy === "deny") throw refused(run.level);
    const key = `${run.level}:${run.runId}`;
    const pending = this.#pending.get(key);
    if (pending) return pending;
    const accepting = this.#accept(run, policy, this.#revisions.get(run.runId) ?? 0).finally(() => { this.#pending.delete(key); });
    this.#pending.set(key, accepting);
    return accepting;
  }

  async forget(runId: string): Promise<void> {
    this.#revisions.set(runId, (this.#revisions.get(runId) ?? 0) + 1);
    await rm(this.#file(runId), { force: true });
  }

  async #accept(run: FullAccessRun, policy: FullAccessPolicy, revision: number): Promise<void> {
    const file = this.#file(run.runId);
    try {
      const confirmed = CONFIRMED[await readFile(file, "utf8")];
      if (confirmed?.includes(run.level)) {
        if (this.options.fullAccess?.() === "deny") throw refused(run.level);
        return;
      }
      if (!confirmed) throw new DomainError("workspace-full-access-confirmation-invalid", "The local full access confirmation is invalid. Remove it and confirm the run again in VS Code.", 409);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
    if (policy !== "allow" && !await this.options.confirmFullAccess?.(run)) throw refused(run.level);
    if (this.options.fullAccess?.() === "deny" || (this.#revisions.get(run.runId) ?? 0) !== revision) throw refused(run.level);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, run.level === "full" ? "confirmed\n" : "auto\n", { mode: 0o600 });
    if ((this.#revisions.get(run.runId) ?? 0) !== revision) {
      await rm(file, { force: true });
      throw refused(run.level);
    }
  }

  #file(runId: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(runId)) throw new DomainError("workspace-run-id-invalid", "The run ID is not usable as a folder name.", 400);
    return join(this.#directory(), `${runId}.txt`);
  }

  #directory(): string {
    const server = createHash("sha256").update(this.origin).digest("hex");
    return join(this.runsDirectory, "..", "full-access", server);
  }
}
