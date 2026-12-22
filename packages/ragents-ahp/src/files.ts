import { watch, type FSWatcher } from "node:fs";
import { cp, lstat, mkdir, open, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AhpErrorCodes, ContentEncoding, ResourceChangeType, ResourceType, ResourceWriteMode, type CreateResourceWatchParams, type ResourceChange, type ResourceCopyParams,
  type ResourceDeleteParams, type ResourceListResult, type ResourceMoveParams, type ResourceReadParams, type ResourceReadResult, type ResourceResolveParams,
  type ResourceResolveResult, type ResourceWriteParams } from "@microsoft/agent-host-protocol";
import { denied, invalidParams, notFound, ProtocolError } from "./error.ts";

const READ_LIMIT = 64 * 1024 * 1024;
const WATCH_BATCH_MS = 100;

export const fileUri = (file: string): string => pathToFileURL(file).href;

export const pathOf = (uri: string): string => {
  if (typeof uri !== "string" || !uri.startsWith("file:///")) throw denied(`Only files of this machine are available: ${uri}`);
  try { return path.resolve(fileURLToPath(uri)); } catch { throw invalidParams(`The file URI is not valid: ${uri}`); }
};

/** Clients may encode the same URI differently. */
const contentKey = (uri: string): string => { try { return decodeURIComponent(uri); } catch { return uri; } };

const isWithin = (folder: string, file: string): boolean => file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`);

/** The real location of a file that may not exist yet. */
const realLocation = async (file: string): Promise<string> => {
  try { return await realpath(file); }
  catch (cause) {
    const parent = path.dirname(file);
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT" || parent === file) throw cause;
    return path.join(await realLocation(parent), path.basename(file));
  }
};

const translated = async <T>(work: Promise<T>, uri: string): Promise<T> => {
  try { return await work; }
  catch (cause) {
    const { code } = cause as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") throw notFound(`Not found: ${uri}`);
    if (code === "EACCES" || code === "EPERM") throw denied(`No permission: ${uri}`);
    if (code === "EEXIST" || code === "ENOTEMPTY" || code === "ERR_FS_CP_EEXIST") throw new ProtocolError(AhpErrorCodes.AlreadyExists, `Already exists or is not empty: ${uri}`);
    throw cause;
  }
};

const etagOf = (stats: { mtimeMs: number; size: number }): string => `${stats.mtimeMs}-${stats.size}`;

/** Files for clients: names and metadata of the whole machine for picking a folder, contents only inside session folders. */
export class Files {
  readonly #contents = new Map<string, () => Promise<Buffer>>();

  constructor(readonly folders: () => Iterable<string>) {}

  /** Makes content available that is not a file, such as an attachment or the earlier side of a change. */
  provide(uri: string, read: () => Promise<Buffer>): string {
    this.#contents.set(contentKey(uri), read);
    return uri;
  }

  async #open(uri: string): Promise<string> {
    const file = pathOf(uri);
    const real = await translated(realLocation(file), uri);
    for (const folder of this.folders()) {
      const root = await realpath(folder).catch(() => undefined);
      if (root && isWithin(root, real)) return file;
    }
    throw denied(`Outside the session folders: ${uri}`);
  }

  async #change(uri: string): Promise<string> {
    const file = await this.#open(uri);
    if ([...this.folders()].includes(file)) throw denied(`A session folder itself cannot be moved or deleted: ${uri}`);
    return file;
  }

  async resolve(params: ResourceResolveParams): Promise<ResourceResolveResult> {
    const file = pathOf(params.uri);
    const stats = await translated(params.followSymlinks === false ? lstat(file) : stat(file), params.uri);
    return {
      uri: params.uri, type: stats.isDirectory() ? ResourceType.Directory : stats.isSymbolicLink() ? ResourceType.Symlink : ResourceType.File,
      size: stats.size, mtime: stats.mtime.toISOString(), ctime: stats.birthtime.toISOString(), etag: etagOf(stats),
    };
  }

  async list(uri: string): Promise<ResourceListResult> {
    const folder = pathOf(uri);
    const entries = await translated(readdir(folder, { withFileTypes: true }), uri);
    return { entries: await Promise.all(entries.map(async (entry) => {
      const directory = entry.isDirectory()
        || (entry.isSymbolicLink() && await stat(path.join(folder, entry.name)).then((stats) => stats.isDirectory(), () => false));
      return { name: entry.name, type: directory ? "directory" as const : "file" as const };
    })) };
  }

  async read(params: ResourceReadParams): Promise<ResourceReadResult> {
    const provided = this.#contents.get(contentKey(params.uri));
    const position = params.position ?? 0;
    const encoding = params.encoding ?? ContentEncoding.Utf8;
    const result = (data: Buffer, size: number): ResourceReadResult => ({ data: data.toString(encoding === ContentEncoding.Base64 ? "base64" : "utf8"), encoding, size });
    if (provided) {
      const content = await provided();
      return result(content.subarray(position, params.length === undefined ? undefined : position + params.length), content.byteLength);
    }
    const handle = await translated(open(await this.#open(params.uri), "r"), params.uri);
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) throw invalidParams(`Not a file: ${params.uri}`);
      const length = Math.min(params.length ?? Infinity, Math.max(0, stats.size - position));
      if (length > READ_LIMIT) throw invalidParams(`More than ${READ_LIMIT} bytes; read the file in parts.`);
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
      return result(buffer.subarray(0, bytesRead), stats.size);
    } finally { await handle.close(); }
  }

  async write(params: ResourceWriteParams): Promise<void> {
    const file = await this.#open(params.uri);
    const mode = params.mode ?? ResourceWriteMode.Truncate;
    if (mode === ResourceWriteMode.Insert) throw invalidParams("Inserting into a file is not supported.");
    if (params.ifMatch !== undefined) {
      const stats = await translated(stat(file), params.uri);
      if (etagOf(stats) !== params.ifMatch) throw new ProtocolError(AhpErrorCodes.Conflict, `The file has changed: ${params.uri}`);
    }
    const data = Buffer.from(params.data, params.encoding === ContentEncoding.Base64 ? "base64" : "utf8");
    await translated(writeFile(file, data, { flag: `${mode === ResourceWriteMode.Append ? "a" : "w"}${params.createOnly ? "x" : ""}` }), params.uri);
  }

  async makeDirectory(uri: string): Promise<void> { await translated(mkdir(await this.#open(uri), { recursive: true }), uri); }

  async delete(params: ResourceDeleteParams): Promise<void> {
    const file = await this.#change(params.uri);
    const directory = (await translated(lstat(file), params.uri)).isDirectory();
    if (directory && !params.recursive && (await readdir(file)).length > 0) throw new ProtocolError(AhpErrorCodes.AlreadyExists, `The folder is not empty: ${params.uri}`);
    await translated(rm(file, { recursive: directory }), params.uri);
  }

  async move(params: ResourceMoveParams): Promise<void> {
    const source = await this.#change(params.source);
    const destination = await this.#destination(params);
    await translated(rename(source, destination), params.source);
  }

  async copy(params: ResourceCopyParams): Promise<void> {
    const source = await this.#open(params.source);
    await translated(cp(source, await this.#destination(params), { recursive: true }), params.source);
  }

  async #destination({ destination, failIfExists }: ResourceMoveParams | ResourceCopyParams): Promise<string> {
    const file = await this.#change(destination);
    if (failIfExists && await lstat(file).then(() => true, () => false)) throw new ProtocolError(AhpErrorCodes.AlreadyExists, `Already exists: ${destination}`);
    return file;
  }

  async watch(params: CreateResourceWatchParams, report: (changes: ResourceChange[]) => void): Promise<FSWatcher> {
    const root = await this.#open(params.uri);
    const directory = (await translated(stat(root), params.uri)).isDirectory();
    const matches = (globs: readonly string[] | undefined, name: string): boolean => globs?.some((glob) => path.matchesGlob(name, glob)) ?? false;
    const changed = new Map<string, boolean>();
    let timer: NodeJS.Timeout | undefined;
    const flush = async (): Promise<void> => {
      timer = undefined;
      const entries = [...changed];
      changed.clear();
      report(await Promise.all(entries.map(async ([file, renamed]) => {
        const exists = await lstat(file).then(() => true, () => false);
        return { uri: fileUri(file), type: !exists ? ResourceChangeType.Deleted : renamed ? ResourceChangeType.Added : ResourceChangeType.Updated };
      })));
    };
    return watch(root, { recursive: directory && params.recursive === true }, (event, name) => {
      const relative = (directory ? name ?? "" : path.basename(root)).split(path.sep).join("/");
      if (matches(params.excludes?.items, relative) || (params.includes?.items.length && !matches(params.includes.items, relative))) return;
      const file = directory ? path.join(root, relative) : root;
      changed.set(file, changed.get(file) || event === "rename");
      timer ??= setTimeout(() => void flush(), WATCH_BATCH_MS).unref();
    });
  }
}
