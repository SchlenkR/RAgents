import { readHostApiVersion } from "../../server/src/host-version";

const FIRST_HOST_API_WITH_PATH_NAMES = 26;

const HOST_SETTINGS = ["PROCESS_SANDBOX", "RAGENTS_BASH", "RAGENTS_RG"] as const;

export type HostSettings = Readonly<Partial<Record<typeof HOST_SETTINGS[number], string>>>;

const pathName = (key: string): string => `RAGENTS__WORKSPACE__${key}`;

const usesPathNames = (hostPath: string): boolean => {
  try {
    return readHostApiVersion(hostPath) >= FIRST_HOST_API_WITH_PATH_NAMES;
  } catch (cause) {
    throw new Error(`The host in ${hostPath} was not started because its version cannot be determined: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
};

export const givenHostSettings = (environment: NodeJS.ProcessEnv): HostSettings =>
  Object.fromEntries(HOST_SETTINGS.flatMap((key) => {
    const value = environment[pathName(key)] ?? environment[key];
    return value === undefined ? [] : [[key, value]];
  }));

export const withHostSettings = (environment: NodeJS.ProcessEnv, hostPath: string, settings: HostSettings): NodeJS.ProcessEnv => {
  const nameOf = usesPathNames(hostPath) ? pathName : (key: string): string => key;
  const replaced = new Set(HOST_SETTINGS.flatMap((key) => [key, pathName(key)]));
  return {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => !replaced.has(name))),
    ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [nameOf(key), value])),
  };
};
