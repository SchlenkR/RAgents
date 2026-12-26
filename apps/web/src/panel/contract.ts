import type { RunShareAccess, RunSharing } from "@ragents/engine/src/domain/model";
import type { HostStartProgress } from "@ragents/engine/src/runtime/host-progress";
import type { RunListDetail, WorkstationSecret } from "@ragents/engine/src/plugin-types";
import type { RunShareTarget, RunSharingResult } from "@ragents/host/api/contracts";
import type { RunPanelAnchor, RunPanelLooks, RunPanelTheme } from "@ragents/ui/run-panel/host-contract.ts";

/** A server of the extension: a RAgents server by address or a local profile that the extension starts itself. */
export type ConnectionKind = "server" | "profile";

export type ConnectionState =
  | { readonly kind: "stopped" }
  | { readonly kind: "starting"; readonly progress?: HostStartProgress }
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  | { readonly kind: "unreachable"; readonly message: string }
  | { readonly kind: "login-required"; readonly mode: "password" | "token" }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

/** An environment variable that a profile's configuration requires with env("NAME") without it being set. */
export interface MissingEnvironment {
  readonly variable: string;
  /** The configuration section that needs it, for example a plugin. */
  readonly section: string;
  readonly key: string;
}

export interface ConnectionRun {
  readonly id: string;
  readonly title: string;
  readonly state: "running" | "waiting" | "stopped" | "idle" | "ended";
  readonly pendingActions: number;
  readonly notice?: "unseen" | "updated";
  readonly updatedAt: number;
  /** The run's session metadata values by contribution ID, for plugin sections on Start. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** Who created the run; missing for a run created without sign-in. */
  readonly owner?: string;
  /** The local host that holds the run; only in the list of all local runs. */
  readonly origin?: HostOrigin;
  /** Metadata for the run list and its row descriptions. */
  readonly details?: readonly RunListDetail[];
  /** Why the server locked the run; the row does not open it, deleting stays possible. */
  readonly locked?: string;
  /** The user may change whom the run is shared with; the row offers "Share ...". */
  readonly canShare?: true;
  /** For a user who may change it: the run is shared with anyone. */
  readonly shared?: true;
  /** Active recipients with display names, only for runs owned by the signed-in user. */
  readonly sharing?: RunSharingResult["sharing"];
  /** For a user who sees the run only through a share: what it permits; such a row is never deleted. */
  readonly sharedAccess?: RunShareAccess;
}

/** The sharing panel of a run on Start or Runs; the host loads and saves, the page draws what it gets. */
export interface PanelSharing {
  readonly connection: string;
  readonly runId: string;
  /** What the server returned last; missing while loading and after a failed load. */
  readonly result?: RunSharingResult;
  /** Loading or saving is under way. */
  readonly pending?: true;
  /** Why the server refused the last load or save. */
  readonly error?: string;
}

export interface ConnectionEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly kind: "skill" | "script";
  /** The template group on Start; a run script without its own category is listed under "Run scripts". */
  readonly category: string;
  /** A guide asks questions before the start; the template is then labeled "Set up" instead of "Start". */
  readonly guided?: boolean;
}

/** Where the server points: a local profile, an address, or an address whose distributed profile runs on a local host. */
export type ConnectionRoute =
  | { readonly kind: "profile"; readonly profile: string }
  | { readonly kind: "server"; readonly host: string; readonly localHost: boolean };

export interface HostOrigin {
  readonly profile: string;
  /** Folder of the VS Code window or "command line". */
  readonly place: string;
}

export const originLabel = ({ profile, place }: HostOrigin): string => `${profile}, ${place}`;

/** A RAgents host on this computer: one of the configured local profiles or one that another window or the command line started. */
export interface LocalHostView {
  readonly key: string;
  readonly pid?: number;
  readonly origin: HostOrigin;
  /** The configured local profiles this host serves; empty for a host that only runs on this computer. */
  readonly connections: readonly string[];
  /** Missing while they are unknown. */
  readonly runs?: readonly ConnectionRun[];
  /** Why the host did not provide its runs. */
  readonly runError?: string;
}

export interface ConnectionView {
  readonly name: string;
  readonly kind: ConnectionKind;
  /** Address of the server or path of the profile file. */
  readonly address: string;
  readonly route: ConnectionRoute;
  readonly state: ConnectionState;
  readonly workstationSecrets?: readonly (Pick<WorkstationSecret, "name" | "label" | "url"> & { readonly set: boolean })[];
  readonly runs: readonly ConnectionRun[];
  readonly entries: readonly ConnectionEntry[];
  /** The template from entries that the plus on the chip uses and that comes first on Start; without it a new run is an empty chat. */
  readonly defaultEntry?: string;
  /** New runs are allowed; without the right only the list remains. */
  readonly canCreate: boolean;
  readonly canDelete?: boolean;
  readonly canCreateFree?: boolean;
  /** The signed-in user, if the server manages users. */
  readonly user?: string;
  /** The most recently tried user name; the sign-in form takes it over. */
  readonly loginUser?: string;
  /** Credentials are stored in the SecretStorage so the extension signs in to the server silently. */
  readonly savedLogin?: boolean;
  /** Error of the last action on this server, directly in its row. */
  readonly problem?: string;
  /** Start or takeover failed because of this environment variable; the row leads from here to the value and the retry. */
  readonly missingEnvironment?: MissingEnvironment;
  /** Extension and server carry a different RAgents version; an error if the workstation is not registered because of it. */
  readonly versionNotice?: ConnectionNotice;
}

export interface ConnectionNotice {
  readonly level: "error" | "warning";
  readonly text: string;
}

/** The four pages of the extension; "run" shows the run panel instead of this page. */
export type PanelPage = "start" | "runs" | "run" | "connections";

/** The pages the panel may switch to itself; openRun leads to the run. */
export const PANEL_PAGES = ["start", "runs", "connections"] as const;

export interface PanelState {
  readonly theme: RunPanelTheme;
  /** Palette, inline code style, corners, and table spacing from the host's settings; without it the defaults apply. */
  readonly looks?: RunPanelLooks;
  readonly page: PanelPage;
  readonly connections: readonly ConnectionView[];
  /** The profile files in the host folder; the dialog offers them, without a host the list stays empty. */
  readonly profileSuggestions: readonly string[];
  /** The ragents.connections setting is invalid; the page names the reason. */
  readonly problem?: string;
  /** The profile path most recently chosen in the file dialog; the dialog takes it over. */
  readonly pickedProfileFile?: string;
  /** Missing values for locally started hosts. */
  readonly missingSecrets?: readonly string[];
  readonly otherHosts?: readonly {
    pid: number; folders: readonly string[]; profile: string; kind: string; version: string; runningTurns?: number;
  }[];
  readonly localHosts?: readonly LocalHostView[];
  /** The open sharing panel; without it, none is open. */
  readonly sharing?: PanelSharing;
  readonly revoking?: PanelSharing;
  /** A short message on Start, such as for a run that left the list because it is no longer shared with the user. */
  readonly notice?: string;
}

/** The state comes from the extension, first embedded in the page, then as a message. */
export interface PanelStateMessage {
  readonly type: "ragents.panel.state";
  readonly state: PanelState;
}

/** What a button in the view's title bar or the Runs button of the server's interface opens over the view; without it the dropdown closes. */
export interface PanelDropdown {
  readonly kind: "runs" | "environments";
  readonly state: PanelState;
  readonly current?: { readonly connection: string; readonly runId?: string };
  /** The Runs button in the iframe that opened it; without it the dropdown belongs to the title bar. */
  readonly anchor?: RunPanelAnchor;
}

export interface PanelDropdownMessage {
  readonly type: "ragents.dropdown";
  readonly dropdown?: PanelDropdown;
}

/** What the panel page sends to the extension. */
export type PanelAction =
  | { readonly action: "page"; readonly page: (typeof PANEL_PAGES)[number] }
  | { readonly action: "refreshHosts" }
  | { readonly action: "settingsFile" }
  | { readonly action: "pickProfile" }
  | { readonly action: "showOutput" }
  | { readonly action: "addServer"; readonly name: string; readonly url: string }
  | { readonly action: "addProfile"; readonly name: string; readonly profileFile: string }
  | { readonly action: "updateServer"; readonly name: string; readonly newName: string; readonly url: string }
  | { readonly action: "updateProfile"; readonly name: string; readonly newName: string; readonly profileFile: string }
  | { readonly action: "remove" | "connect" | "disconnect" | "logout" | "startProfile" | "stopProfile" | "retry"; readonly name: string }
  /** Set a local host variable and retry the failed host if given. */
  | { readonly action: "setSecret"; readonly name: string; readonly connection?: string }
  | { readonly action: "setWorkstationSecret" | "removeWorkstationSecret" | "openSecretPage"; readonly name: string; readonly connection: string }
  | { readonly action: "login"; readonly name: string; readonly user: string; readonly password: string }
  | { readonly action: "login"; readonly name: string; readonly token: string }
  | { readonly action: "openRun"; readonly name: string; readonly runId: string }
  | { readonly action: "openLocalRun"; readonly pid: number; readonly runId: string }
  | { readonly action: "deleteRuns"; readonly name: string; readonly runIds: readonly string[] }
  /** Start shows it as starting until the next state; the host also sends one when the start opens no run. */
  | { readonly action: "newRun"; readonly name: string; readonly entryId?: string }
  /** Opens the sharing panel of a run; the host loads its sharing into PanelState.sharing. */
  | { readonly action: "openSharing"; readonly name: string; readonly runId: string }
  /** Replaces the whole sharing and keeps the saved state or refusal in the open panel. */
  | { readonly action: "share"; readonly name: string; readonly runId: string; readonly sharing: RunSharing }
  | { readonly action: "revokeShare"; readonly name: string; readonly runId: string; readonly target: RunShareTarget }
  | { readonly action: "closeSharing" }
  /** The page can draw the dropdown; the extension answers with it while it is open. */
  | { readonly action: "dropdownReady" }
  | { readonly action: "closeDropdown" }
  | { readonly action: "showRuns" | "selectEnvironment"; readonly name: string };

export type PanelActionMessage = PanelAction & { readonly type: "ragents.panel" };

const text = (value: unknown, key: string): boolean => typeof (value as Record<string, unknown>)[key] === "string";

const isShareAccess = (value: unknown): boolean => value === "read" || value === "write";

const isSharing = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  const { everyone, users } = value as { everyone?: unknown; users?: unknown };
  return (everyone === null || isShareAccess(everyone)) && Array.isArray(users) && users.every((user: unknown) =>
    typeof user === "object" && user !== null && text(user, "userId") && isShareAccess((user as { access?: unknown }).access));
};

export const isPanelActionMessage = (value: unknown): value is PanelActionMessage => {
  if (typeof value !== "object" || value === null || (value as { type?: unknown }).type !== "ragents.panel") return false;
  switch ((value as { action?: unknown }).action) {
    case "page": return (PANEL_PAGES as readonly unknown[]).includes((value as { page?: unknown }).page)
      && (value as { connection?: unknown }).connection === undefined;
    case "refreshHosts": case "settingsFile": case "pickProfile": case "showOutput": return true;
    case "addServer": return text(value, "name") && text(value, "url");
    case "addProfile": return text(value, "name") && text(value, "profileFile");
    case "updateServer": return text(value, "name") && text(value, "newName") && text(value, "url");
    case "updateProfile": return text(value, "name") && text(value, "newName") && text(value, "profileFile");
    case "remove": case "connect": case "disconnect": case "logout": case "startProfile": case "stopProfile": case "retry": return text(value, "name");
    case "setWorkstationSecret": case "removeWorkstationSecret": case "openSecretPage": return text(value, "name") && text(value, "connection");
    case "setSecret": return text(value, "name") && ((value as { connection?: unknown }).connection === undefined || text(value, "connection"));
    case "login": return text(value, "name") && (text(value, "token") || (text(value, "user") && text(value, "password")));
    case "openRun": return text(value, "name") && text(value, "runId");
    case "openLocalRun": return Number.isSafeInteger((value as { pid?: unknown }).pid) && text(value, "runId");
    case "deleteRuns": {
      const runIds = (value as { runIds?: unknown }).runIds;
      return text(value, "name") && Array.isArray(runIds) && runIds.every((runId) => typeof runId === "string");
    }
    case "newRun": return text(value, "name") && ((value as { entryId?: unknown }).entryId === undefined || text(value, "entryId"));
    case "openSharing": return text(value, "name") && text(value, "runId");
    case "share": return text(value, "name") && text(value, "runId") && isSharing((value as { sharing?: unknown }).sharing);
    case "revokeShare": {
      const target = (value as { target?: unknown }).target;
      return text(value, "name") && text(value, "runId") && typeof target === "object" && target !== null
        && ("kind" in target && (target.kind === "all" || target.kind === "everyone" || target.kind === "user" && text(target, "userId")));
    }
    case "closeSharing": case "dropdownReady": case "closeDropdown": return true;
    case "showRuns": case "selectEnvironment": return text(value, "name");
    default: return false;
  }
};

export const isPanelDropdownMessage = (value: unknown): value is PanelDropdownMessage =>
  typeof value === "object" && value !== null && (value as { type?: unknown }).type === "ragents.dropdown";

export const isPanelStateMessage = (value: unknown): value is PanelStateMessage =>
  typeof value === "object" && value !== null && (value as { type?: unknown }).type === "ragents.panel.state"
  && typeof (value as { state?: unknown }).state === "object";
