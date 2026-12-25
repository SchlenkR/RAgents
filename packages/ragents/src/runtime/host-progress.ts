/** The steps of fetching a host package, with the bytes of its download. */
export type HostPackageProgress =
  | { readonly kind: "fetching"; readonly version: string; readonly downloadedBytes: number; readonly totalBytes?: number }
  | { readonly kind: "unpacking"; readonly version: string }
  | { readonly kind: "installing"; readonly version: string };

/** What a starting host is doing: fetching its package or a step that only has a name. */
export type HostStartProgress =
  | { readonly kind: "step"; readonly detail: string }
  | HostPackageProgress;

export type HostPackageProgressListener = (progress: HostPackageProgress) => void;
export type HostStartProgressListener = (progress: HostStartProgress) => void;

const MEBIBYTE = 1024 * 1024;

/** Whole megabytes, below ten with one decimal, so that a small package does not read "0 of 1 MB". */
const megabytes = (bytes: number, scale: number): string => (bytes / MEBIBYTE).toFixed(scale < 10 * MEBIBYTE ? 1 : 0);

export const hostProgressText = (progress: HostStartProgress): string => {
  switch (progress.kind) {
    case "step": return progress.detail;
    case "unpacking": return `Unpacking host ${progress.version} ...`;
    case "installing": return `Installing host ${progress.version} ...`;
    case "fetching": {
      const { version, downloadedBytes, totalBytes } = progress;
      return totalBytes === undefined
        ? `Fetching host ${version}, ${megabytes(downloadedBytes, downloadedBytes)} MB`
        : `Fetching host ${version}, ${megabytes(downloadedBytes, totalBytes)} of ${megabytes(totalBytes, totalBytes)} MB`;
    }
  }
};

/** The downloaded share in percent; undefined while the total is unknown. */
export const hostProgressShare = (progress: HostStartProgress | undefined): number | undefined =>
  progress?.kind === "fetching" && progress.totalBytes ? Math.min(100, progress.downloadedBytes / progress.totalBytes * 100) : undefined;
