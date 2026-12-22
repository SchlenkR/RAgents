import { objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";
import { permissionModesWith, type PermissionMode } from "./permissions.ts";

export interface Model {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Empty when the model has no effort levels. */
  readonly effortLevels: readonly string[];
}

export interface Command {
  readonly name: string;
  readonly description: string;
}

export interface Capabilities {
  readonly version: string;
  readonly models: readonly Model[];
  readonly permissionModes: readonly PermissionMode[];
  readonly permissionMode: string;
  readonly commands: readonly Command[];
}

/** Picks what is needed from the first response; the account data next to it stays unread. */
export const capabilitiesFrom = (response: JsonObject): Capabilities => {
  const permissionMode = textFrom(response.current_permission_mode) ?? "default";
  return {
    version: textFrom(response.claude_code_version) ?? "",
    models: objectsFrom(response.models).map((model) => ({
      id: textFrom(model.value) ?? "",
      name: textFrom(model.displayName) ?? textFrom(model.value) ?? "",
      description: textFrom(model.description) ?? "",
      effortLevels: textsFrom(model.supportedEffortLevels),
    })),
    permissionModes: permissionModesWith(permissionMode),
    permissionMode,
    commands: objectsFrom(response.commands).map((command) => ({ name: textFrom(command.name) ?? "", description: textFrom(command.description) ?? "" })),
  };
};
