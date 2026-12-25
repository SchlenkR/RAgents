import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";
import { create as createTar } from "tar";
import { releaseArchive } from "../../../scripts/package/host-package.ts";

/** A file of the archive below its top folder; mode 0o755 makes it executable. */
export interface ReleaseFile {
  readonly content: string;
  readonly mode?: number;
}

export const machineTarget = `${process.platform}-${process.arch}`;

/** The smallest host: the files isHostRoot and the version check read. */
export const hostFiles = (version: string): Readonly<Record<string, ReleaseFile>> => ({
  "app/package.json": { content: JSON.stringify({ name: "@schlenkr/ragents", version }) },
  "app/apps/server/src/main.ts": { content: "" },
});

/** A runtime Node for unix archives: a script that records how it was called and, started as host, announces the address in RAGENTS_TEST_HOST_URL. */
export const recordingNode: ReleaseFile = {
  mode: 0o755,
  content: `#!${process.execPath}
require("node:fs").appendFileSync(process.env.RAGENTS_TEST_NODE_CALLS, JSON.stringify({ node: __filename, args: process.argv.slice(2), cwd: process.cwd() }) + "\\n");
if (process.argv.includes("src/main.ts")) {
  console.log(JSON.stringify({ ragents: { url: process.env.RAGENTS_TEST_HOST_URL, token: process.env.RAGENTS_TEST_HOST_TOKEN, pid: process.pid } }));
  setInterval(() => undefined, 1000);
}
`,
};

const zipped = (files: readonly (readonly [string, Buffer])[]): Buffer => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(content);
    const local = Buffer.alloc(30 + nameBytes.byteLength);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(content), 14);
    local.writeUInt32LE(packed.byteLength, 18);
    local.writeUInt32LE(content.byteLength, 22);
    local.writeUInt16LE(nameBytes.byteLength, 26);
    nameBytes.copy(local, 30);
    const central = Buffer.alloc(46 + nameBytes.byteLength);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(content), 16);
    central.writeUInt32LE(packed.byteLength, 20);
    central.writeUInt32LE(content.byteLength, 24);
    central.writeUInt16LE(nameBytes.byteLength, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    locals.push(local, packed);
    centrals.push(central);
    offset += local.byteLength + packed.byteLength;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length, 8);
  end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(directory.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
};

/** Writes v<version>/ like a GitHub release: the archive of one platform and the manifest with its SHA-256; Windows archives use backslashes like PowerShell. */
export const writeRelease = async (releases: string, version: string, target: string, files: Readonly<Record<string, ReleaseFile>>): Promise<string> => {
  const name = releaseArchive(version, target);
  const top = name.replace(/\.(?:tar\.gz|zip)$/, "");
  const folder = path.join(releases, `v${version}`);
  mkdirSync(folder, { recursive: true });
  const archive = path.join(folder, name);
  if (target.startsWith("win32-")) {
    writeFileSync(archive, zipped(Object.entries(files).map(([file, { content }]) => [`${top}\\${file.replaceAll("/", "\\")}`, Buffer.from(content)] as const)));
  } else {
    const staging = mkdtempSync(path.join(tmpdir(), "ragents-release-fixture-"));
    try {
      for (const [file, { content, mode }] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(staging, top, file)), { recursive: true });
        writeFileSync(path.join(staging, top, file), content, { mode: mode ?? 0o644 });
      }
      await createTar({ gzip: true, file: archive, cwd: staging, portable: true }, [top]);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(path.join(folder, "release-manifest.json"), JSON.stringify({ format: 2, version, files: { [name]: sha256 } }));
  return archive;
};

export interface ServedReleases {
  readonly url: string;
  /** The paths of the archives sent so far. */
  readonly downloads: () => readonly string[];
  readonly close: () => Promise<void>;
}

export interface ServedReleaseOptions {
  readonly chunkSize?: number;
  readonly chunkDelayMs?: number;
  readonly omitContentLength?: boolean;
  readonly gzip?: boolean;
}

/** Serves a release folder over loopback; with a gate, archives wait until that file exists. */
export const serveReleases = async (releases: string, gate?: string, options: ServedReleaseOptions = {}): Promise<ServedReleases> => {
  const downloads: string[] = [];
  const server = createServer((request, response) => {
    const file = path.join(releases, ...decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname).split("/").filter(Boolean));
    if (!file.startsWith(releases) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      response.writeHead(404).end("Not Found");
      return;
    }
    const send = (): void => {
      if (gate && !file.endsWith(".json") && !existsSync(gate)) { setTimeout(send, 20); return; }
      if (!file.endsWith(".json")) downloads.push(path.relative(releases, file).split(path.sep).join("/"));
      const content = options.gzip ? gzipSync(readFileSync(file)) : readFileSync(file);
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        ...(options.gzip ? { "content-encoding": "gzip" } : {}),
        ...(options.omitContentLength ? {} : { "content-length": String(content.length) }),
      });
      const chunkSize = options.chunkSize;
      const chunkDelayMs = options.chunkDelayMs;
      if (chunkSize === undefined || chunkDelayMs === undefined) {
        response.end(content);
        return;
      }
      let offset = 0;
      const write = (): void => {
        if (offset >= content.length) { response.end(); return; }
        const end = Math.min(offset + chunkSize, content.length);
        response.write(content.subarray(offset, end));
        offset = end;
        setTimeout(write, chunkDelayMs);
      };
      write();
    };
    send();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    downloads: () => [...downloads],
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
};
