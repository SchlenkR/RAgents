import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

/** The real path, even for a folder that does not exist yet: its nearest existing ancestor is resolved. */
export const canonicalPath = (entry: string): string => {
  try {
    return realpathSync(entry);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    const info = (() => {
      try { return lstatSync(entry); }
      catch (cause) {
        const code = (cause as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") throw cause;
        return undefined;
      }
    })();
    if (info?.isSymbolicLink()) throw error;
    const parent = path.dirname(entry);
    return parent === entry ? entry : path.join(canonicalPath(parent), path.basename(entry));
  }
};
