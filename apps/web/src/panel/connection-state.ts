import type { ConnectionStateName } from "@ragents/ui/ui/state-vocabulary.ts";
import { hostProgressText } from "@ragents/engine/src/runtime/host-progress";
import type { ConnectionView, MissingEnvironment } from "./contract";

/** The state of a server in the vocabulary of the pages; a connected local profile is not "connected" but ready. */
export const connectionState = (connection: ConnectionView): ConnectionStateName => {
  switch (connection.state.kind) {
    case "stopped": return "stopped";
    case "starting":
    case "connecting": return "starting";
    case "connected": return connection.kind === "profile" ? "ready" : "connected";
    case "unreachable": return "unreachable";
    case "login-required": return "login-required";
    case "forbidden": return "forbidden";
    case "failed": return "failed";
  }
};

/** Why a missing environment variable holds up the start: which one and what the profile needs it for. */
const missingEnvironmentDetail = (missing: MissingEnvironment): string =>
  `${missing.variable} has no value. The profile needs it for ${missing.section}.${missing.key}.`;

/** What a starting or connecting server is doing right now. */
export const busyStep = (connection: ConnectionView): string | undefined => {
  const state = connection.state;
  if (state.kind === "connecting") return "Connecting ...";
  if (state.kind !== "starting") return undefined;
  return state.progress ? hostProgressText(state.progress) : "Starting ...";
};

/** The reason that belongs to the state; it appears in the server's second line. */
export const stateDetail = (connection: ConnectionView): string | undefined => {
  if (connection.missingEnvironment) return missingEnvironmentDetail(connection.missingEnvironment);
  const state = connection.state;
  if (state.kind === "unreachable" || state.kind === "forbidden" || state.kind === "failed") return state.message;
  return undefined;
};

export const kindLabel = (connection: ConnectionView): string => connection.kind === "profile" ? "local profile" : "server";

/** The route line below the name: the local profile, the server's host, or the server whose profile runs locally. */
export const routeLabel = (connection: ConnectionView): string => {
  const route = connection.route;
  if (route.kind === "profile") return `local \u00b7 ${route.profile}`;
  return route.localHost ? `${route.host} \u00b7 local` : route.host;
};

export const busyState = (connection: ConnectionView): boolean => connection.state.kind === "starting" || connection.state.kind === "connecting";
