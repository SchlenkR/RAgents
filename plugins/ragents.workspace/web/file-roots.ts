import type { SessionInfo } from "@ragents/web/api";
import { workspaceAccessible } from "@ragents/web/PluginRegistry";
import { WORKSPACE_METADATA_ID } from "../contract";
import { workspaceMetadataFrom } from "./WorkspaceBinding";

export interface FileRoot {
  id: string;
  label: string;
  emptyHint: string;
}

const workspaceRoot: FileRoot = {
  id: "workspace", label: "Working directory", emptyHint: "There is nothing in the run's working directory yet.",
};

const storageRoot: FileRoot = {
  id: "files", label: "File storage", emptyHint: "There is nothing in the run's file storage yet.",
};

/** The roots a viewer may read: the run's own need technical insight, those of plugins their own right. */
export const fileRootsOf = (session: SessionInfo, access: { can: (right: string) => boolean }): readonly FileRoot[] => [
  ...(access.can("runs.inspect") ? [...(workspaceAccessible(session) ? [workspaceRoot] : []), storageRoot] : []),
  ...(workspaceMetadataFrom(session.metadata?.[WORKSPACE_METADATA_ID])?.folders ?? [])
    .filter(({ readRight }) => access.can(readRight))
    .map(({ id, label }) => ({ id, label, emptyHint: "This folder is empty." })),
];
