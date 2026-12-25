import type { DiscoveredHost } from "../../server/src/host-registry";
import type { ConnectionView, HostOrigin, LocalHostView } from "../../web/src/panel/contract";

export interface LocalHostInput {
  /** The configured local profiles with the process of their host while it runs. */
  readonly profiles: readonly { readonly view: ConnectionView; readonly pid: number | undefined }[];
  readonly discovered: readonly DiscoveredHost[];
  /** Addresses that already have a tab of their own as a configured server. */
  readonly serverUrls: readonly string[];
  /** The folders of this window. */
  readonly folders: readonly string[];
}

const folderName = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

const originOf = (profile: string, kind: DiscoveredHost["kind"], folders: readonly string[]): HostOrigin =>
  ({ profile, place: kind !== "vscode" ? "command line" : folders[0] === undefined ? "no folder" : folderName(folders[0]) });

/** localhost and 127.0.0.1 name the same host on this computer, so only the port tells two addresses apart. */
const loopbackPort = (address: string): string | undefined => {
  const { protocol, hostname, port } = new URL(address);
  return protocol === "http:" && (hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.")) ? port : undefined;
};

/** Every host of this computer once: the configured local profiles, then the hosts that other windows or the command line started. */
export const localHostViews = ({ profiles, discovered, serverUrls, folders }: LocalHostInput): LocalHostView[] => {
  // Entries with the same profile file share one host in this window.
  const files = [...new Set(profiles.map(({ view }) => view.address))];
  const configured = files.map((file): LocalHostView => {
    const entries = profiles.filter(({ view }) => view.address === file);
    const pid = entries.find((entry) => entry.pid !== undefined)?.pid;
    const runs = entries.find(({ view }) => view.state.kind === "connected")?.view.runs
      ?? discovered.find((host) => host.pid === pid)?.runs;
    return {
      key: `profile:${file}`,
      origin: originOf(entries[0]!.view.name, "vscode", folders),
      connections: entries.map(({ view }) => view.name),
      ...(runs === undefined ? {} : { runs }),
    };
  });
  const profilePids = new Set(profiles.map(({ pid }) => pid));
  const serverPorts = new Set(serverUrls.map(loopbackPort));
  const nameOf = (profile: string): string =>
    profiles.find(({ view }) => view.route.kind === "profile" && view.route.profile === profile)?.view.name ?? profile;
  const others = discovered
    .filter((host) => !profilePids.has(host.pid) && !serverPorts.has(loopbackPort(host.url)))
    .map((host): LocalHostView => ({
      key: `pid:${host.pid}`,
      pid: host.pid,
      origin: originOf(nameOf(host.profile), host.kind, host.folders),
      connections: [],
      ...(host.runs === undefined ? {} : { runs: host.runs }),
      ...(host.runError === undefined ? {} : { runError: host.runError }),
    }));
  return [...configured, ...others];
};
