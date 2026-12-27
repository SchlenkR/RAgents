import { homedir } from "node:os";
import path from "node:path";
import { canonicalPath } from "./canonical-path.js";
import { containsWorkspacePath } from "./paths.js";

/** The folder an application gives its RAgents in RAGENTS_HOME; undefined when the user's shared folder applies. */
export const ownHome = (environment: NodeJS.ProcessEnv = process.env, kind: path.PlatformPath = path): string | undefined => {
  const configured = environment.RAGENTS_HOME;
  if (configured === undefined) return undefined;
  // On Windows "\data" depends on the current drive, so two processes would mean different folders.
  const driveless = kind.sep === "\\" && kind.parse(configured).root.length < 3;
  if (!kind.isAbsolute(configured) || driveless) throw new Error(`RAGENTS_HOME must be an absolute path, not "${configured}".`);
  return kind.resolve(configured);
};

/** The user's shared folder: `%LOCALAPPDATA%\ragents` on Windows, otherwise `~/.local/share/ragents`. */
const sharedDataRoot = (home: string, platform: NodeJS.Platform, environment: NodeJS.ProcessEnv): string => {
  if (platform !== "win32") return path.resolve(home, ".local/share/ragents");
  const local = environment.LOCALAPPDATA;
  if (!local) throw new Error("LOCALAPPDATA is not set; on Windows the data folder is in %LOCALAPPDATA%\\ragents.");
  return path.join(local, "ragents");
};

/** Where this RAgents keeps its data: RAGENTS_HOME, otherwise the user's shared folder. */
export const ragentsDataRoot = (
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): string => ownHome(environment) ?? sharedDataRoot(home, platform, environment);

/** Every data root that agents must not reach: an own home does not open the user's shared folder. */
export const protectedDataRoots = (
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): readonly string[] => [...new Set([ragentsDataRoot(home, platform, environment), sharedDataRoot(home, platform, environment)])];

/** With an own home, a data folder must not lead back into the user's shared one, not even through a link. */
export const outsideSharedData = (directory: string, environment: NodeJS.ProcessEnv = process.env): string => {
  const own = ownHome(environment);
  if (own === undefined) return directory;
  const [home, shared, physical] = [own, sharedDataRoot(homedir(), process.platform, environment), directory].map(canonicalPath) as [string, string, string];
  if (containsWorkspacePath(home, physical) || !containsWorkspacePath(shared, physical)) return directory;
  throw new Error(`RAGENTS_HOME is ${own}, but DATA_DIR points to the user's data folder ${physical}. Remove DATA_DIR or choose another folder.`);
};

/** The tools folder of a plugin: what its provisioning puts on this machine. */
export const pluginToolsDirectory = (dataDirectory: string, pluginId: string): string =>
  path.join(dataDirectory, "tools", pluginId);

/** A workspace has no profile; its tools live in a data folder of its own next to those of the profiles. */
export const workspaceDataDirectory = (home = homedir()): string => path.join(ragentsDataRoot(home), "workspace");

/** The data folder of this process: DATA_DIR as on the server, otherwise the one of the workspace without a profile. */
export const hostDataDirectory = (environment: NodeJS.ProcessEnv = process.env): string =>
  outsideSharedData(path.resolve(environment.DATA_DIR ?? workspaceDataDirectory()), environment);
