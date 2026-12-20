import * as vscode from "vscode";
import { dirname, join } from "node:path";

export const workstationFullAccessOptions = (globalStorageDirectory?: string) => ({
  protectedPaths: (): readonly string[] => {
    if (!globalStorageDirectory) return [];
    const user = dirname(dirname(globalStorageDirectory));
    return [dirname(globalStorageDirectory), join(user, "settings.json"), join(user, "profiles"), join(dirname(user), "Machine")];
  },
  fullAccess: (): "ask" | "allow" | "deny" => {
    const policy = vscode.workspace.getConfiguration("ragents").get<string>("workstation.fullAccess", "ask");
    return policy === "allow" || policy === "deny" ? policy : "ask";
  },
  confirmFullAccess: async ({ name, runId, level }: { readonly name: string; readonly runId: string; readonly level: "auto" | "full" }) => {
    const allow = `Allow ${level} access`;
    return await vscode.window.showWarningMessage(
      `${allow} for the run "${name}" (${runId})?`,
      { modal: true, detail: "The run can read and change every file this account can access, run commands without an OS sandbox, "
        + "and use the full inherited environment, including credentials, plus workstation secrets saved for this server. "
        + (level === "auto" ? "The server checks each command first and stops what your messages did not ask for; the check can miss something. " : "")
        + "This decision is remembered on this machine for this run." },
      allow,
    ) === allow;
  },
});
