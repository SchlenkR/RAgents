import path from "node:path";
import { Type } from "typebox";
import { defineRunFunction, DomainError, type RunFunction } from "@ragents/engine";
import { discoverHosts } from "@ragents/host/host-registry.js";
import { alwaysAvailable } from "@ragents/host/plugin-support/tool-availability.js";

export const hostsTool = (allowed: (runId: string) => boolean, discover = discoverHosts): RunFunction => defineRunFunction({
  name: "ragents_hosts",
  label: "Other local hosts",
  description: "List other RAgents hosts on this machine and their recent visible runs. Read-only. Requires administrator access.",
  schema: Type.Object({}, { additionalProperties: false }),
  resultSchema: Type.Object({
    hosts: Type.Array(Type.Object({
      profile: Type.String(), workspace: Type.Array(Type.String()), kind: Type.String(), version: Type.String(),
      runs: Type.Union([Type.Null(), Type.Array(Type.Object({ title: Type.String(), state: Type.String(), lastActivity: Type.String() }))]),
      moreRuns: Type.Boolean(),
    })),
    moreHosts: Type.Boolean(),
  }),
  available: alwaysAvailable,
  executionMode: "sequential",
  run: async ({ caller }) => {
    if (!allowed(caller.runId)) throw new DomainError("hosts-forbidden", "Local host discovery requires administrator access.", 403);
    const hosts = await discover([process.pid]);
    return {
      hosts: hosts.slice(0, 20).map(({ profile, folders, kind, version, runs }) => ({
        profile, workspace: folders.slice(0, 8).map((folder) => path.basename(folder)), kind, version,
        runs: runs?.slice(0, 10).map(({ title, state, locked, updatedAt }) => ({
          title: title.slice(0, 120), state: locked === undefined ? state : "locked", lastActivity: new Date(updatedAt).toISOString(),
        })) ?? null,
        moreRuns: (runs?.length ?? 0) > 10,
      })),
      moreHosts: hosts.length > 20,
    };
  },
});
