import { stat } from "node:fs/promises";
import { resolveReadPathAsync, resolveToCwd } from "@ragents/agent";
import type { WorkspaceAccessLevel } from "./context.js";
import { WorkspaceOperationError } from "./errors.js";
import { assertNarrowWorkspaceGrant, validateWorkspaceGrants } from "./grants.js";
import type { WorkspaceModuleFactory, WorkspaceModuleHost } from "./module.js";
import { allowedWorkspacePath, expandPathVariables, expandWorkspaceAlias, resolvedWorkspacePath, rootsOfFields, workspacePathRoots } from "./paths.js";

export const ACCESS_OPERATIONS = { inspect: "access.inspect", withinStrict: "access.withinStrict" } as const;

export interface WorkspaceAccessInspection {
  readonly path: string;
  readonly kind: "file" | "directory" | "missing";
  readonly reachable: boolean;
}

/** A call judged at one level must not start at another, for example after the owner has switched the run in between. */
export const assertCheckedLevel = (checked: WorkspaceAccessLevel | undefined, current: WorkspaceAccessLevel): void => {
  if (checked !== undefined && checked !== current) {
    throw new WorkspaceOperationError("workspace-access-changed", "The run's access changed before the call started. Make the call again.", 409);
  }
};

const addressed = async (host: WorkspaceModuleHost, runId: string, input: unknown) => {
  const request = input as { path?: unknown; access?: unknown } | null;
  if (typeof request?.path !== "string" || !request.path.trim() || request.path.includes("\0") || (request.access !== "read" && request.access !== "write")) {
    throw new WorkspaceOperationError("workspace-path-invalid", "Give a path and read or write access.", 400);
  }
  const context = await host.contextFor(runId);
  const requested = expandPathVariables(expandWorkspaceAlias(request.path, context.workspaceAliases ?? {}), context.pathVariables ?? {});
  const resolved = request.access === "read" ? await resolveReadPathAsync(requested, context.cwd) : resolveToCwd(requested, context.cwd);
  return { context, request: { access: request.access }, resolved, canonical: await resolvedWorkspacePath(resolved) } as const;
};

export const accessModule: WorkspaceModuleFactory = (host) => ({
  operations: {
    /** Whether the strict level would reach the path, whatever the run's current level is. */
    [ACCESS_OPERATIONS.withinStrict]: async ({ runId, input }): Promise<boolean> => {
      const { context, request, canonical } = await addressed(host, runId, input);
      const roots = await workspacePathRoots({ ...context, access: { level: "strict" } }, canonical, request.access === "write").catch((error: unknown) => {
        if (error instanceof WorkspaceOperationError && error.code === "workspace-process-namespace") return [];
        throw error;
      });
      return allowedWorkspacePath(canonical, roots).then(() => true, () => false);
    },
    [ACCESS_OPERATIONS.inspect]: async ({ runId, input }): Promise<WorkspaceAccessInspection> => {
      const { context, request, resolved, canonical } = await addressed(host, runId, input);
      const info = await stat(canonical).catch((error: NodeJS.ErrnoException) => {
        if ((error.code === "ENOENT" || error.code === "ENOTDIR") && request.access === "write") return undefined;
        throw error;
      });
      if (info && !info.isFile() && !info.isDirectory()) throw new WorkspaceOperationError("workspace-path-invalid", "Access grants require a regular file or a folder.", 400);
      const roots = await workspacePathRoots(context, canonical, request.access === "write").catch((error: unknown) => {
        if (error instanceof WorkspaceOperationError && error.code === "workspace-process-namespace") assertNarrowWorkspaceGrant(canonical, context.grantPolicy);
        throw error;
      });
      const reachable = await allowedWorkspacePath(canonical, roots).then(() => true, () => false);
      if (!reachable) {
        assertNarrowWorkspaceGrant(resolved, context.grantPolicy);
        await validateWorkspaceGrants([{ path: canonical, access: request.access }], context.grantPolicy);
      }
      return { path: canonical, kind: info?.isDirectory() ? "directory" : info ? "file" : "missing", reachable };
    },
  },
  footprints: {
    [ACCESS_OPERATIONS.withinStrict]: (input) => ({ roots: rootsOfFields(input, "path") }),
    [ACCESS_OPERATIONS.inspect]: (input) => ({ roots: rootsOfFields(input, "path") }),
  },
});
