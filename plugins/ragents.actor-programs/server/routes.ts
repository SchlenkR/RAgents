import { randomBytes } from "node:crypto";
import type { HttpRouteContribution } from "@ragents/engine";
import { guardedJsonRoute } from "@ragents/host/plugin-support/http.js";
import { ACTOR_VIEW_ID_MAX_LENGTH } from "@ragents/host/plugin-support/actor-programs/contract.js";
import type { ActorProgramRuntime } from "./runtime.js";

export const miniAppsApiPrefix = "/api/plugins/ragents.actor-programs";

const framePattern = new RegExp(`^${miniAppsApiPrefix.replaceAll(".", "\\.")}\/runs\/([A-Za-z0-9_-]{1,64})\/apps\/([a-z][a-z0-9_.-]{0,${ACTOR_VIEW_ID_MAX_LENGTH - 1}})\/frame$`);

export interface MiniAppFrameOptions {
  ensureSession: (runId: string) => void;
  runtime: ActorProgramRuntime;
}

/** The plugin's only delivery route: the HTML of the mini-app frame; everything else is methods. */
export const createMiniAppFrameRoutes = (options: MiniAppFrameOptions): HttpRouteContribution[] => [
  {
    id: "ragents.actor-programs.frame",
    isApiPath: (pathname) => pathname.startsWith(miniAppsApiPrefix),
    matches: (request, url) => request.method === "GET" && framePattern.test(url.pathname),
    handle: async ({ request, response, url }) => {
      const match = url.pathname.match(framePattern);
      if (!match) throw new Error("Invalid app route.");
      const [, runId, appId] = match;
      await guardedJsonRoute({
        request,
        response,
        ensureSession: () => options.ensureSession(runId!),
        errorStatus: 404,
        handle: async () => {
          const revision = url.searchParams.get("revision") ?? "";
          const nonce = randomBytes(18).toString("base64");
          const frame = options.runtime.frame(runId!, appId!, revision);
          const { frameHtml, frameContentSecurityPolicy } = await import("./frame.js");
          const content = Buffer.from(frameHtml(frame, nonce), "utf8");
          response.writeHead(200, {
            "Cache-Control": "no-store",
            "Content-Security-Policy": frameContentSecurityPolicy(nonce),
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": content.byteLength,
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          });
          response.end(content);
        },
      });
    },
  },
];
