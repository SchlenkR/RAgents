import { rpc } from "@ragents/web/rpc";
import { isBrowseRoot, workspaceContracts, type FolderListing, type FolderPreview } from "../contract";

export const fetchBrowseListing = (runId: string, root: string, directory: string, signal?: AbortSignal): Promise<FolderListing> =>
  isBrowseRoot(root) ? rpc.call(workspaceContracts.browse.list, { runId, root, path: directory }, { signal })
    : rpc.call(workspaceContracts.folders.list, { runId, folder: root, path: directory }, { signal });

export const fetchBrowsePreview = (runId: string, root: string, file: string, signal?: AbortSignal): Promise<FolderPreview> =>
  isBrowseRoot(root) ? rpc.call(workspaceContracts.browse.preview, { runId, root, path: file }, { signal })
    : rpc.call(workspaceContracts.folders.preview, { runId, folder: root, path: file }, { signal });
