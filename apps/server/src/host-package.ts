import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { entries } from "tar";
import { hasWorkstationOwner, type HttpRouteContribution } from "@ragents/engine";
import type { HostPackageDownload } from "./api/contracts.js";
import { hostRoot, readHostPackage } from "./host-version.js";
import { writeJson } from "./plugin-support/http.js";
import { isLocalRequest, isLoopbackRequest } from "./local-request.js";

export interface ServedHostPackage {
  readonly download: HostPackageDownload;
  readonly content: Buffer;
}

const installedFiles = async (root: string, prefix = ""): Promise<string[]> => {
  const children = await readdir(path.join(root, prefix), { withFileTypes: true });
  const files = await Promise.all(children.filter((entry) => entry.name !== "node_modules").map(async (entry) => {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) return installedFiles(root, relative);
    if (!entry.isFile()) throw new Error(`The installed host contains a non-package file: ${relative}`);
    return [relative];
  }));
  return files.flat();
};

export const loadServedHostPackage = async (file: string | undefined, root = hostRoot()): Promise<ServedHostPackage | undefined> => {
  if (!file) return undefined;
  try {
    const host = readHostPackage(root);
    if (host?.name !== "@schlenkr/ragents" && host?.name !== "@schlenkr/ragents-headless") throw new Error("RAGENTS_HOST_TARBALL requires an installed @schlenkr/ragents or @schlenkr/ragents-headless host");
    const content = await readFile(file);
    const files = new Set<string>();
    for await (const entry of entries(content, { strict: true })) {
      const relative = entry.path.slice("package/".length);
      if (!entry.path.startsWith("package/") || !relative || relative.split("/").some((part) => ["..", ".", "node_modules", ".git", ""].includes(part)) || entry.type !== "File") {
        throw new Error(`The host tarball contains a non-package entry: ${entry.path}`);
      }
      if (files.has(relative)) throw new Error(`The host tarball repeats ${relative}`);
      files.add(relative);
      if (!(await readFile(path.join(root, relative))).equals(await entry.bytes())) throw new Error(`The host tarball does not match the installed host: ${relative}`);
    }
    const installed = (await installedFiles(root)).sort();
    if (installed.join("\n") !== [...files].sort().join("\n")) throw new Error("The host tarball file set does not match the installed host");
    const download = {
      path: "/api/host-package",
      integrity: `sha512-${createHash("sha512").update(content).digest("base64")}`,
      ...(host.headless ? { headless: true } : {}),
    } as const;
    return { content, download };
  } catch (cause) {
    throw new Error(`RAGENTS_HOST_TARBALL ${file}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
};

export const hostPackageRoute = (host: ServedHostPackage | undefined): HttpRouteContribution => ({
  id: "ragents.host-package",
  requiredRights: ["runs.write"],
  isApiPath: (pathname) => pathname === "/api/host-package",
  matches: (request, url) => ["GET", "HEAD"].includes(request.method ?? "") && url.pathname === "/api/host-package",
  handle: async ({ request, response, access }) => {
    if (!access.can("runs.write")) {
      writeJson(response, 403, { error: "Downloading the host requires workstation registration access (runs.write).", code: "access-denied" });
      return;
    }
    if (!hasWorkstationOwner(access, isLoopbackRequest(request) && isLocalRequest(request))) {
      writeJson(response, 403, { error: "A host download over the network requires a profile with signed-in users.", code: "workspace-client-login-required" });
      return;
    }
    if (!host) {
      writeJson(response, 404, { error: "This server offers no host package download.", code: "host-package-unavailable" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": host.content.length,
      "Content-Disposition": 'attachment; filename="ragents-host.tgz"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Ragents-Integrity": host.download.integrity,
    });
    response.end(request.method === "HEAD" ? undefined : host.content);
  },
});
