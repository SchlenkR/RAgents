import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { LanguageServerDescription, WorkspaceExecutorContribution } from "@ragents/workspace-executor";

export const ROSLYN_SERVER_KEY = "ROSLYN_LANGUAGE_SERVER";
export const ROSLYN_SERVER_VARIABLE = "RAGENTS__LSP_ROSLYN__ROSLYN_LANGUAGE_SERVER";
export const ROSLYN_SERVER_FILE = "roslyn/Microsoft.CodeAnalysis.LanguageServer.dll";

const languages = { ".cs": "csharp" } as const;

export const roslynLanguageServer: LanguageServerDescription = {
  id: "roslyn",
  label: "Roslyn",
  languages,
  rootDescription: "the .sln file (or a single .csproj)",
  solutionExtensions: [".sln", ".slnx"],
};

const dotnetCommand = (server: string, args: readonly string[]): { command: string; args: string[] } =>
  server.toLowerCase().endsWith(".dll")
    ? { command: "dotnet", args: [server, ...args] }
    : { command: server, args: [...args] };

const serverPath = (toolsDirectory: string): string => {
  const configured = process.env[ROSLYN_SERVER_VARIABLE];
  if (configured) return configured;
  const provisioned = path.join(toolsDirectory, ...ROSLYN_SERVER_FILE.split("/"));
  if (existsSync(provisioned)) return provisioned;
  throw new Error("Microsoft.CodeAnalysis.LanguageServer does not exist on this machine: neither is "
    + `${ROSLYN_SERVER_VARIABLE} set nor does ${provisioned} exist. A workspace fetches it with `
    + `pnpm provision --workspace, a server via pnpm provision <profile>; ${ROSLYN_SERVER_VARIABLE} overrides both`);
};

export const executor: WorkspaceExecutorContribution = (machine) => ({
  languageServers: [{
    ...roslynLanguageServer,
    resolveRoot: (workspaceRoot, root) => machine.resolveRootFile(workspaceRoot, root, [".sln", ".slnx", ".csproj"]),
    rootDirectory: (root) => path.dirname(root),
    launch: async (context, root) => ({
      label: "Roslyn",
      ...dotnetCommand(serverPath(machine.toolsDirectory), [
        "--stdio",
        "--logLevel", "Warning",
        "--extensionLogDirectory", path.join(context.logDirectory, "roslyn-logs"),
      ]),
      cwd: path.dirname(root),
      env: context.env,
      uid: context.uid,
      gid: context.gid,
      rootUri: pathToFileURL(path.dirname(root)).href,
      languages,
      newFileSettleMs: 2_000,
    }),
    open: async (session, root, timeoutMs) => {
      const uri = pathToFileURL(root).href;
      const loaded = session.waitForNotification(timeoutMs, "projects loaded",
        (method) => method === "workspace/projectInitializationComplete");
      if (root.toLowerCase().endsWith(".csproj")) session.notify("project/open", { projects: [uri] });
      else session.notify("solution/open", { solution: uri });
      await loaded;
      return `Loaded ${path.basename(root)}`;
    },
  }],
});
