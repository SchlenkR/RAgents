type Environment = Readonly<Record<string, string | undefined>>;

const PREFIX = "RAGENTS__";
const SEPARATOR = "__";

export const HOST_SECTION = "host";

const shortSection = (section: string): string => section.replace(/^ragents\./, "");

export const sectionVariablePart = (section: string): string =>
  shortSection(section).replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();

export const configurationVariable = (section: string, key: string): string =>
  `${PREFIX}${sectionVariablePart(section)}${SEPARATOR}${key}`;

export const configurationVariablesIn = (environment: Environment): readonly string[] =>
  Object.keys(environment).filter((name) => name.toUpperCase().startsWith(PREFIX) && environment[name] !== undefined).sort();

export const HOST_LAUNCH_KEYS = [
  "PORT", "BIND_ADDRESS", "ALLOWED_ORIGINS", "DATA_DIR", "PLUGINS", "PRODUCT_PROFILE", "PRODUCT_ID", "PRODUCT_TITLE",
  "RAGENTS_HOST_TARBALL", "ACCESS_TOKEN",
] as const;

export type HostLaunchKey = typeof HOST_LAUNCH_KEYS[number];

export const isHostLaunchKey = (key: string): key is HostLaunchKey => (HOST_LAUNCH_KEYS as readonly string[]).includes(key);

export const launchValue = (key: HostLaunchKey, environment: Environment = process.env): string | undefined =>
  environment[configurationVariable(HOST_SECTION, key)] ?? environment[key];

export const environmentValue = (section: string, key: string, environment: Environment = process.env): string | undefined =>
  section === HOST_SECTION && isHostLaunchKey(key) ? launchValue(key, environment) : environment[configurationVariable(section, key)];

export const withLaunchValues = (environment: Environment, values: Readonly<Partial<Record<HostLaunchKey, string>>>): NodeJS.ProcessEnv => {
  const replaced = new Set(Object.keys(values).map((key) => configurationVariable(HOST_SECTION, key)));
  return { ...Object.fromEntries(Object.entries(environment).filter(([name]) => !replaced.has(name))), ...values };
};

export const setLaunchValue = (key: HostLaunchKey, value: string): void => {
  delete process.env[configurationVariable(HOST_SECTION, key)];
  process.env[key] = value;
};

export interface ConfigurationSetting {
  readonly path: string;
  readonly section: string;
  readonly key: string;
  readonly variable: string;
  readonly value: string;
}

export const SECRET_KEY_PATTERN = /(_PAT|_KEY|_TOKEN|_SECRET|_PASSWORD)$/;

export const secretSetting = ({ path, variable }: ConfigurationSetting): Error => new Error(
  `--set ${path} is a secret and must not appear on the command line, which every process list shows; set ${variable} in the environment`);

export const parseSetting = (argument: string | undefined): ConfigurationSetting => {
  const separator = argument?.indexOf("=") ?? -1;
  const path = argument === undefined || separator < 0 ? argument : argument.slice(0, separator);
  const [, section, key] = /^(.+)\.([^.]+)$/.exec(path ?? "") ?? [];
  if (argument === undefined || separator < 0 || !section || !key) {
    throw new Error(`--set needs <plugin>.<KEY>=<value>${path === undefined ? "" : `, not ${path}`}`);
  }
  const setting = { path: path!, section, key, variable: configurationVariable(section, key), value: argument.slice(separator + 1) };
  if (SECRET_KEY_PATTERN.test(key)) throw secretSetting(setting);
  return setting;
};

export const distinctSettings = (settings: readonly ConfigurationSetting[], switches: Readonly<Partial<Record<HostLaunchKey, unknown>>>): readonly ConfigurationSetting[] => {
  for (const [index, { path, variable }] of settings.entries()) {
    if (settings.findIndex((other) => other.variable === variable) !== index) throw new Error(`--set ${path} was given twice`);
    const key = HOST_LAUNCH_KEYS.find((candidate) => configurationVariable(HOST_SECTION, candidate) === variable);
    if (key !== undefined && switches[key] !== undefined) {
      throw new Error(`--set ${path} and --${key.toLowerCase().replaceAll("_", "-")} name the same value; use one of them`);
    }
  }
  return settings;
};

export const settingArguments = (settings: readonly ConfigurationSetting[]): readonly string[] =>
  settings.flatMap(({ path, value }) => ["--set", `${path}=${value}`]);

let appliedSettings: readonly ConfigurationSetting[] = [];

export const applySettings = (settings: readonly ConfigurationSetting[]): void => {
  appliedSettings = settings;
  for (const { variable, value } of settings) process.env[variable] = value;
};

export const appliedSetting = (variable: string): ConfigurationSetting | undefined =>
  appliedSettings.find((setting) => setting.variable === variable);

export const originOf = (variable: string): string => {
  const setting = appliedSetting(variable);
  return setting ? `--set ${setting.path}` : `the environment variable ${variable}`;
};

const settingPath = (section: string, key: string): string => `${shortSection(section)}.${key}`;

const sentence = (text: string): string => `${text[0]!.toUpperCase()}${text.slice(1)}`;

const editDistance = (left: string, right: string): number => {
  const last = [...left].reduce<readonly number[]>((previous, character, row) =>
    [...right].reduce<readonly number[]>((current, other, column) =>
      [...current, Math.min(current[column]! + 1, previous[column + 1]! + 1, previous[column]! + (character === other ? 0 : 1))],
    [row + 1]), Array.from({ length: right.length + 1 }, (_, index) => index));
  return last.at(-1)!;
};

const nearest = (name: string, candidates: readonly string[]): string | undefined =>
  candidates.map((candidate) => ({ candidate, distance: editDistance(name, candidate) }))
    .sort((left, right) => left.distance - right.distance)[0]?.candidate;

export interface ConfigurationTarget {
  readonly variable: string;
  readonly section: string;
  readonly key: string;
}

const partsOf = (sections: readonly string[]): ReadonlyMap<string, string> => {
  const parts = new Map<string, string>();
  for (const section of [HOST_SECTION, ...sections]) {
    const part = sectionVariablePart(section);
    const other = parts.get(part);
    if (other !== undefined && other !== section) {
      throw new Error(`${other === HOST_SECTION ? "The host section" : `The plugin ${other}`} and the plugin ${section} share the variable name `
        + `${PREFIX}${part}${SEPARATOR}<KEY>; rename one of the plugins`);
    }
    parts.set(part, section);
  }
  return parts;
};

const unknownSection = (variable: string, parts: ReadonlyMap<string, string>): Error => {
  const rest = variable.slice(PREFIX.length);
  const known = [...parts.keys()];
  const setting = appliedSetting(variable);
  if (setting) {
    const section = parts.get(nearest(sectionVariablePart(setting.section), known)!)!;
    return new Error(`--set ${setting.path} names no known plugin; did you mean --set ${settingPath(section, setting.key)}? `
      + `The form is --set <plugin>.<KEY>=<value>; known are ${[...parts.values()].map(shortSection).join(", ")}`);
  }
  const joined = known.filter((part) => !rest.includes(SEPARATOR) && rest.toUpperCase().startsWith(`${part}_`)).sort((left, right) => right.length - left.length)[0];
  const [part, ...key] = rest.split(SEPARATOR);
  const suggestion = joined !== undefined
    ? `${joined}${SEPARATOR}${rest.slice(joined.length).replace(/^_+/, "")}`
    : `${nearest(part!.toUpperCase(), known)!}${SEPARATOR}${key.join(SEPARATOR) || "<KEY>"}`;
  return new Error(`The environment variable ${variable} names no known plugin; did you mean ${PREFIX}${suggestion}? `
    + `The form is ${PREFIX}<PLUGIN>${SEPARATOR}<KEY>; known are ${known.join(", ")}`);
};

export const configurationTargets = (sections: readonly string[], environment: Environment = process.env): readonly ConfigurationTarget[] => {
  const parts = partsOf(sections);
  return configurationVariablesIn(environment).map((variable) => {
    const [, part, key] = /^RAGENTS__(.+?)__(.+)$/.exec(variable) ?? [];
    const section = part === undefined ? undefined : parts.get(part);
    if (section === undefined || !key) throw unknownSection(variable, parts);
    return { variable, section, key };
  });
};

export const undeclaredKey = ({ variable, section, key }: ConfigurationTarget, declared: readonly string[]): Error => {
  const suggestion = nearest(key.toUpperCase(), declared);
  const spelling = (declaredKey: string): string =>
    appliedSetting(variable) ? `--set ${settingPath(section, declaredKey)}` : configurationVariable(section, declaredKey);
  return new Error(`${sentence(originOf(variable))} names ${section}.${key}, which is not declared; `
    + (suggestion === undefined ? "the plugin declares no keys" : `did you mean ${spelling(suggestion)}? Declared are ${declared.join(", ")}`));
};
