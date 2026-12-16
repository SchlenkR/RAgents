import { Type, type Static } from "typebox";
import { defineRunFunction, literalUnion, type ToolScope } from "@ragents/engine";
import { alwaysAvailable } from "@ragents/host/plugin-support/tool-availability.js";
import { noteTypes, type Request, type Settings } from "../contract.js";

export type Send = (runId: string, request: Request, signal?: AbortSignal) => Promise<unknown>;

const closed = { additionalProperties: false };
const name = Type.String({ minLength: 1, maxLength: 255, description: "Memory name or file name, optionally ending in .md" });
const offset = Type.Optional(Type.Integer({ minimum: 0, description: "Continue at the next offset returned by the previous page" }));
const type = literalUnion(noteTypes);
const next = Type.Optional(Type.Integer());
const details = { type: Type.Optional(type), inbox: Type.Boolean() };
const readResult = Type.Object({ body: Type.String(), description: Type.String(), ...details, next }, closed);
const listResult = Type.Object({
  results: Type.Array(Type.Object({
    name: Type.String(), file: Type.Optional(Type.String()), ...details, preview: Type.String(),
    direction: Type.Optional(literalUnion(["to", "from", "both"])),
  }, closed)), next,
}, closed);

export function memoryTools(settings: Settings, send: Send) {
  const invoke = ({ caller, signal }: ToolScope, request: Request) => send(caller.runId, request, signal);
  const read = defineRunFunction({
    name: "memory_read", label: "Read Memory", available: alwaysAvailable,
    description: "Read one project memory note, up to 8000 characters at a time.",
    schema: Type.Object({ name, offset }, closed), resultSchema: readResult,
    run: (scope, _, input) => invoke(scope, { ...input, kind: "read" }) as Promise<Static<typeof readResult>>,
  });
  const search = defineRunFunction({
    name: "memory_search", label: "Search Memory", available: alwaysAvailable,
    description: "Find project memory notes containing all query terms in any order, ignoring case. Newest first, ten per page.",
    schema: Type.Object({
      query: Type.String({ maxLength: 500, description: "Whitespace-separated terms can occur across name, description and body. Empty lists recent notes." }),
      type: Type.Optional(type), offset,
    }, closed), resultSchema: listResult,
    run: (scope, _, input) => invoke(scope, { ...input, kind: "search" }) as Promise<Static<typeof listResult>>,
  });
  const links = defineRunFunction({
    name: "memory_links", label: "Follow Memory Links", available: alwaysAvailable,
    description: "Find linked notes, ten per page. To means outgoing, from means incoming, both means reciprocal.",
    schema: Type.Object({ name, offset }, closed), resultSchema: listResult,
    run: (scope, _, input) => invoke(scope, { ...input, kind: "links" }) as Promise<Static<typeof listResult>>,
  });
  const store = defineRunFunction({
    name: "memory_store", label: "Save Memory", available: alwaysAvailable,
    description: "Add a new durable note to the project's memory inbox for human review.",
    schema: Type.Object({
      name: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S", description: "Short topic for links" }),
      description: Type.String({ minLength: 1, maxLength: 320, pattern: "\\S", description: "When this note is useful" }),
      type,
      body: Type.String({ minLength: 1, maxLength: 16000, pattern: "\\S", description: "Markdown note. Link related notes with [[name]]." }),
    }, closed), resultSchema: Type.String(),
    run: (scope, _, note) => invoke(scope, {
      kind: "store", note, actor: scope.caller.actorId, modified: new Date().toISOString(),
    }) as Promise<string>,
  });
  return [...settings.memoryRead ? [read, search, links] : [], ...settings.memoryWrite ? [store] : []];
}
