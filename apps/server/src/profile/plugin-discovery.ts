import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PluginWebAddresses } from "@ragents/engine";
import { loadExecutorContribution, type LoadedExecutorContribution } from "@ragents/workspace-executor";
import { announceBundles } from "../host-resolution.js";
import { checkedHostApiRecord, isHeadlessPackage } from "../host-version.js";
import { isPluginModule, type PluginModule } from "../plugin-support/plugin-module.js";
import {
  bundlesRoot,
  isPluginPath,
  pluginFolderFor,
  pluginIdOf,
  pluginsRoot,
  registerPluginFolder,
} from "../plugin-support/plugins-root.js";
import { assertBundleRevision, assertHostNames, BUNDLE_MANIFEST_FILE, isBuiltInBundle, readBundleManifest, sourceRevisionOf, type BundleManifest } from "./bundle-manifest.js";

/** The built-in bundles; build folders of the build tool start with a dot and do not count. */
export const discoverPluginIds = (root = bundlesRoot): readonly string[] => {
  if (!existsSync(root)) return [];
  const folders = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  for (const id of folders) {
    if (!existsSync(path.join(root, id, BUNDLE_MANIFEST_FILE))) throw new Error(`${path.join(root, id)} is not a bundle: ${BUNDLE_MANIFEST_FILE} is missing`);
  }
  return folders;
};

export interface ResolvedPlugin {
  readonly id: string;
  readonly folder: string;
  readonly manifest: BundleManifest;
}

const builtInFolder = (id: string, root: string): string => {
  const folder = path.join(root, id);
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return folder;
  if (existsSync(path.join(pluginsRoot, id, "ragents-plugin.json"))) {
    throw new Error(`The built-in plugin ${id} is not built: ${folder} is missing; build it in the checkout with pnpm build:plugins`);
  }
  throw new Error(`Unknown plugin ${id}; built in are: ${discoverPluginIds(root).join(", ")}`);
};

/** Resolves the profile's entries to bundles; ids come from bundles/, paths from anywhere on disk. */
export const resolvePluginEntries = (
  entries: readonly string[],
  base = process.cwd(),
  root = bundlesRoot,
): readonly ResolvedPlugin[] => {
  const record = checkedHostApiRecord();
  const headless = isHeadlessPackage();
  const resolved = entries.map((entry) => {
    const folder = isPluginPath(entry) ? pluginFolderFor(entry, base, root) : builtInFolder(entry, root);
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`The plugin ${entry} has no folder ${folder}`);
    }
    const manifest = readBundleManifest(folder);
    if (headless && isBuiltInBundle(folder, root)) assertBundleRevision(folder, manifest);
    assertHostNames(folder, manifest, record);
    return { id: pluginIdOf(folder), folder, manifest };
  });
  const duplicate = resolved.find((plugin, index) => resolved.findIndex((other) => other.id === plugin.id) !== index);
  if (duplicate) throw new Error(`Plugin ${duplicate.id} appears more than once in the plugin list`);
  return resolved;
};

/** The addresses of a web half: the host serves each bundle's web folder under /plugins/<id>/web/, versioned by the bundle revision so no cache keeps an old half. */
export const webAddressesOf = (plugin: ResolvedPlugin): PluginWebAddresses | undefined => {
  const web = plugin.manifest.web;
  if (web === undefined) return undefined;
  const address = (file: string): string => `/plugins/${plugin.id}/${file}?v=${encodeURIComponent(plugin.manifest.revision)}`;
  return { entry: address(web.entry), ...(web.css === undefined ? {} : { css: address(web.css) }) };
};

/** The built-in bundles of the profile whose plugin sources changed since they were built; only a checkout has those sources. */
export const staleBuiltInBundles = (plugins: readonly ResolvedPlugin[], sources = pluginsRoot, root = bundlesRoot): readonly string[] =>
  plugins.filter((plugin) => isBuiltInBundle(plugin.folder, root)
    && existsSync(path.join(sources, plugin.id, "ragents-plugin.json"))
    && sourceRevisionOf(path.join(sources, plugin.id)) !== plugin.manifest.sourceRevision)
    .map((plugin) => plugin.id);

const assertUsesInProfile = (plugins: readonly ResolvedPlugin[]): void => {
  const ids = new Set(plugins.map((plugin) => plugin.id));
  for (const plugin of plugins) {
    const missing = plugin.manifest.uses.find((used) => !ids.has(used));
    if (missing !== undefined) throw new Error(`Plugin ${plugin.id} needs the missing plugin ${missing}; its bundle imports that plugin's exports`);
  }
};

/** Imports the server entry of every bundle; the loader thread learns their folders first, so cross imports resolve. */
export const importBundles = async (plugins: readonly ResolvedPlugin[]): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> => {
  assertUsesInProfile(plugins);
  await announceBundles(new Map(plugins.map((plugin) => [plugin.id, realpathSync.native(plugin.folder)])));
  const loaded = new Map<string, Readonly<Record<string, unknown>>>();
  for (const plugin of plugins) {
    registerPluginFolder(plugin.id, plugin.folder);
    const entry = realpathSync.native(path.join(plugin.folder, plugin.manifest.server));
    try {
      loaded.set(plugin.id, await import(pathToFileURL(entry).href) as Record<string, unknown>);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`The bundle ${plugin.id} does not load: ${reason}`, { cause });
    }
  }
  return loaded;
};

const assertRequires = (ids: readonly string[], modules: ReadonlyMap<string, PluginModule>): void => {
  const positions = new Map(ids.map((id, index) => [id, index]));
  for (const [index, id] of ids.entries()) {
    for (const dependency of modules.get(id)?.requires ?? []) {
      const position = positions.get(dependency);
      if (position === undefined) throw new Error(`Plugin ${id} needs the missing plugin ${dependency}`);
      if (position >= index) throw new Error(`Plugin ${dependency} must be registered before ${id}`);
    }
  }
};

const assertUsesRequired = (plugins: readonly ResolvedPlugin[], modules: ReadonlyMap<string, PluginModule>): void => {
  for (const plugin of plugins) {
    const requires = modules.get(plugin.id)?.requires ?? [];
    const undeclared = plugin.manifest.uses.filter((used) => !requires.includes(used));
    if (undeclared.length > 0) {
      throw new Error(`The bundle ${plugin.id} imports exports of ${undeclared.join(", ")}, but does not name it in requires of its module contract`);
    }
  }
};

export interface LoadedPlugins {
  readonly known: readonly string[];
  readonly ids: readonly string[];
  readonly modules: ReadonlyMap<string, PluginModule>;
  readonly bundles: readonly ResolvedPlugin[];
  /** The plugins whose bundle carries a web half, with the addresses the browser loads it from. */
  readonly web: ReadonlyMap<string, PluginWebAddresses>;
  /** The contributions to every executor, in the order of the plugin list; each machine builds them for itself. */
  readonly executor: readonly LoadedExecutorContribution[];
}

export const loadPlugins = async (
  entries: readonly string[],
  root = bundlesRoot,
  base = process.cwd(),
): Promise<LoadedPlugins> => {
  const plugins = resolvePluginEntries(entries, base, root);
  const discovered = discoverPluginIds(root);
  const known = [...discovered, ...plugins.map((plugin) => plugin.id).filter((id) => !discovered.includes(id))];
  const imported = await importBundles(plugins);
  const modules = new Map(plugins.map((plugin) => {
    const module = imported.get(plugin.id)?.plugin;
    if (!isPluginModule(module)) {
      throw new Error(
        `The bundle ${plugin.id} exports no valid entry point in ${plugin.manifest.server}; expected is `
        + "\"export const plugin: PluginModule\" with a create function");
    }
    return [plugin.id, module] as const;
  }));
  const ids = plugins.map((plugin) => plugin.id);
  assertRequires(ids, modules);
  assertUsesRequired(plugins, modules);
  const web = new Map(plugins.flatMap((plugin) => {
    const addresses = webAddressesOf(plugin);
    return addresses === undefined ? [] : [[plugin.id, addresses] as const];
  }));
  const executor = await Promise.all(plugins.flatMap((plugin) => plugin.manifest.executor === undefined ? []
    : [loadExecutorContribution(plugin.id, path.join(plugin.folder, plugin.manifest.executor))]));
  return { known, ids, modules, bundles: plugins, web, executor };
};
