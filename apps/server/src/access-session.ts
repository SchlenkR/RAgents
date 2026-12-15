import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ACCESS_TOKEN_QUERY, type AccessSnapshot, type AccessUser } from "@ragents/engine";
import type { ResolvedProfileUser } from "./config-file.js";
import { loginSessionStore, loginSessionTtlMs } from "./login-session-store.js";
import { PayloadTooLargeError, readJsonBody, writeJson } from "./plugin-support/http.js";
import { isSameOriginRequest } from "./request-origin.js";

export { isSameOriginRequest } from "./request-origin.js";

export interface AccessSessionOptions {
  users?: readonly ResolvedProfileUser[];
  anonymousUser?: AccessUser;
  cookieName: string;
  dataDir?: string;
  allowedOrigins?: readonly string[];
  sessionTtlMs?: number;
  now?: () => number;
}

interface PasswordRecord {
  user: AccessUser;
  salt: Buffer;
  hash: Buffer;
}

interface LoginSession {
  user: AccessUser;
  lastUsedAt: number;
  expiresAt: number;
  responses: Set<ServerResponse>;
  timer: ReturnType<typeof setTimeout>;
}

const derivePassword = (password: string, salt: Buffer): Promise<Buffer> => new Promise((resolve, reject) => {
  scrypt(password, salt, 32, (error, key) => error ? reject(error) : resolve(key));
});

const digestOf = (token: string): Buffer => createHash("sha256").update(token).digest();

export const createAccessSessionManager = (options: AccessSessionOptions) => {
  if (!/^[A-Za-z0-9_-]+$/.test(options.cookieName)) throw new Error("Invalid name for the sign-in cookie");
  if (options.users?.length === 0) throw new Error("Enabled sign-in needs at least one user");
  if (options.users && options.anonymousUser) throw new Error("User sign-in and anonymous access exclude each other");
  const enabled = options.users !== undefined;
  const now = options.now ?? Date.now;
  const sessionTtlMs = options.sessionTtlMs ?? loginSessionTtlMs();
  if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 1 || !Number.isSafeInteger(now() + sessionTtlMs)) {
    throw new Error("Invalid validity period for sign-ins");
  }
  const store = enabled && options.dataDir ? loginSessionStore(options.dataDir, options.cookieName) : undefined;
  const passwords = new Map<string, PasswordRecord>();
  // Personal tokens are kept in memory only as SHA-256; the comparison runs in constant time over all entries.
  const personalTokens: Array<{ digest: Buffer; user: AccessUser }> = [];
  for (const entry of options.users ?? []) {
    if (passwords.has(entry.id)) throw new Error(`Duplicate user: ${entry.id}`);
    const salt = store ? digestOf(JSON.stringify([store.salt, options.cookieName, entry.id])) : randomBytes(16);
    const user = Object.freeze({ id: entry.id, label: entry.label, rights: Object.freeze([...entry.rights]),
      ...(entry.startEntries ? { startEntries: Object.freeze([...entry.startEntries]) } : {}),
    });
    passwords.set(entry.id, { user, salt, hash: scryptSync(entry.password, salt, 32) });
    if (entry.token === undefined) continue;
    const digest = digestOf(entry.token);
    if (personalTokens.some((known) => timingSafeEqual(known.digest, digest))) throw new Error(`The token of user ${entry.id} already belongs to another user`);
    personalTokens.push({ digest, user });
  }
  const dummySalt = randomBytes(16);
  const dummyHash = randomBytes(32);
  const sessions = new Map<string, LoginSession>();
  let pendingSave: NodeJS.Timeout | undefined;
  const save = (revoked?: string): void => {
    if (!store) return;
    store.save([...sessions].filter(([key]) => key !== revoked).map(([tokenHash, { user, lastUsedAt, expiresAt }]) => ({
      tokenHash, userId: user.id, lastUsedAt, expiresAt,
    })), (id) => passwords.get(id)!.hash);
    clearTimeout(pendingSave);
    pendingSave = undefined;
  };
  const saveRenewals = (): void => {
    if (!store || pendingSave) return;
    pendingSave = setTimeout(() => {
      pendingSave = undefined;
      try { save(); }
      catch (error) { console.error("Could not save renewed sign-ins", error); }
    }, 1000).unref();
  };
  const wellFormed = (token: string | undefined): string | undefined => token !== undefined && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  // Clients without a cookie (VS Code extension, its iframes) send the token as bearer; GET requests without headers (event stream, frames) as a query parameter.
  const tokenFor = (request: IncomingMessage): string | undefined => {
    const authorization = request.headers.authorization;
    if (authorization !== undefined) return wellFormed(/^Bearer (.+)$/.exec(authorization)?.[1]);
    const offered = request.method === "GET" ? new URL(request.url ?? "/", "http://localhost").searchParams.get(ACCESS_TOKEN_QUERY) : null;
    if (offered !== null) return wellFormed(offered);
    const matches = (request.headers.cookie ?? "").split(";").map((part) => part.trim())
      .filter((part) => part.startsWith(`${options.cookieName}=`));
    if (matches.length !== 1) return undefined;
    return wellFormed(matches[0]!.slice(options.cookieName.length + 1));
  };
  // A personal token is only valid as bearer or, for GET, as a query parameter; never as a cookie.
  const offeredToken = (request: IncomingMessage): string | undefined => {
    const authorization = request.headers.authorization;
    if (authorization !== undefined) return /^Bearer (.+)$/.exec(authorization)?.[1];
    if (request.method !== "GET") return undefined;
    return new URL(request.url ?? "/", "http://localhost").searchParams.get(ACCESS_TOKEN_QUERY) ?? undefined;
  };
  const personalUserFor = (request: IncomingMessage): AccessUser | undefined => {
    if (personalTokens.length === 0) return undefined;
    const offered = offeredToken(request);
    if (!offered || offered.length > 512) return undefined;
    const digest = digestOf(offered);
    return personalTokens.find((known) => timingSafeEqual(known.digest, digest))?.user;
  };
  const invalidate = (tokenHash: string): void => {
    const session = sessions.get(tokenHash);
    if (!session) return;
    sessions.delete(tokenHash);
    clearTimeout(session.timer);
    for (const response of session.responses) response.destroy();
    session.responses.clear();
  };
  const commitChange = (request: IncomingMessage, response: ServerResponse, created?: string): boolean => {
    const previous = tokenFor(request);
    const revoked = previous && digestOf(previous).toString("hex");
    if (!created && (!revoked || !sessions.has(revoked))) return true;
    try { save(revoked); }
    catch (error) {
      if (created) invalidate(created);
      console.error("Could not save sign-in sessions", error);
      writeJson(response, 500, { error: "Could not save the sign-in change." });
      return false;
    }
    if (revoked) invalidate(revoked);
    return true;
  };
  const addSession = (tokenHash: string, user: AccessUser, lastUsedAt: number, expiresAt: number): void => {
    const schedule = (remaining: number) => setTimeout(() => {
      const session = sessions.get(tokenHash);
      if (!session) return;
      const delay = session.expiresAt - now();
      if (delay > 0) session.timer = schedule(delay);
      else invalidate(tokenHash);
    }, Math.min(remaining, 2_147_483_647)).unref();
    sessions.set(tokenHash, { user, lastUsedAt, expiresAt, responses: new Set(), timer: schedule(expiresAt - now()) });
  };
  if (store) {
    for (const entry of store.sessions) {
      const record = passwords.get(entry.userId);
      if (!record || !store.valid(entry, record.hash)) continue;
      const expiresAt = Math.min(entry.expiresAt, entry.lastUsedAt + sessionTtlMs);
      if (expiresAt > now()) addSession(entry.tokenHash, record.user, entry.lastUsedAt, expiresAt);
    }
    if (store.sessions.length) save();
  }
  const sessionFor = (request: IncomingMessage, response?: ServerResponse): LoginSession | undefined => {
    const token = tokenFor(request);
    if (!token) return undefined;
    const tokenHash = digestOf(token).toString("hex");
    const session = sessions.get(tokenHash);
    const time = now();
    if (session && session.expiresAt <= time) {
      invalidate(tokenHash);
      return undefined;
    }
    if (session && response) {
      session.lastUsedAt = time;
      session.expiresAt = time + sessionTtlMs;
      if (offeredToken(request) === undefined) response.setHeader("Set-Cookie", cookie(request, token, Math.ceil(sessionTtlMs / 1000)));
      saveRenewals();
    }
    return session;
  };
  const snapshot = (request: IncomingMessage, response?: ServerResponse): AccessSnapshot => ({
    enabled,
    user: enabled ? personalUserFor(request) ?? sessionFor(request, response)?.user ?? null : options.anonymousUser ?? null,
  });
  const cookie = (request: IncomingMessage, token: string, age: number): string =>
    `${options.cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}`
    + ((request.socket as { encrypted?: boolean }).encrypted ? "; Secure" : "");
  const handle = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (!["/api/access", "/api/access/login", "/api/access/logout"].includes(url.pathname)) return false;
    const expected = url.pathname === "/api/access" ? "GET" : "POST";
    if (request.method !== expected) {
      response.setHeader("Allow", expected);
      writeJson(response, 405, { error: "Method not allowed" });
      return true;
    }
    if (expected === "GET") {
      writeJson(response, 200, snapshot(request, response));
      return true;
    }
    if (!isSameOriginRequest(request, options.allowedOrigins)) {
      writeJson(response, 403, { error: "Sign-in and sign-out are only possible from the same website" });
      return true;
    }
    if (!enabled) {
      writeJson(response, 409, { error: "Sign-in is turned off in this profile" });
      return true;
    }
    if (url.pathname === "/api/access/logout") {
      if (!commitChange(request, response)) return true;
      response.setHeader("Set-Cookie", cookie(request, "", 0));
      writeJson(response, 200, { enabled, user: null } satisfies AccessSnapshot);
      return true;
    }
    if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
      writeJson(response, 415, { error: "Sign-in requires application/json" });
      return true;
    }
    try {
      const credentials = await readJsonBody(request, (body) => {
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("User id and password are missing");
        const value = body as Record<string, unknown>;
        if (Object.keys(value).some((key) => key !== "id" && key !== "password")
          || typeof value.id !== "string" || !value.id || value.id.length > 64
          || typeof value.password !== "string" || !value.password || value.password.length > 2048) {
          throw new Error("User id and password are invalid");
        }
        return { id: value.id, password: value.password };
      }, "The sign-in does not contain valid JSON", 4096);
      const record = passwords.get(credentials.id);
      const hash = await derivePassword(credentials.password, record?.salt ?? dummySalt);
      const matches = timingSafeEqual(hash, record?.hash ?? dummyHash);
      if (!record || !matches) {
        writeJson(response, 401, { error: "User id or password is incorrect" });
        return true;
      }
      const token = randomBytes(32).toString("base64url");
      const tokenHash = digestOf(token).toString("hex");
      const time = now();
      addSession(tokenHash, record.user, time, time + sessionTtlMs);
      if (!commitChange(request, response, tokenHash)) return true;
      response.setHeader("Set-Cookie", cookie(request, token, Math.ceil(sessionTtlMs / 1000)));
      writeJson(response, 200, { enabled, user: record.user } satisfies AccessSnapshot);
    } catch (error) {
      if (!request.aborted && !response.destroyed) {
        writeJson(response, error instanceof PayloadTooLargeError ? 413 : 400, {
          error: error instanceof PayloadTooLargeError ? "The sign-in data is too large" : "The sign-in data is invalid",
        });
      }
    }
    return true;
  };
  const track = (request: IncomingMessage, response: ServerResponse): void => {
    const session = sessionFor(request, response);
    if (!session) return;
    session.responses.add(response);
    const release = () => {
      session.responses.delete(response);
      response.off("close", release);
      response.off("finish", release);
    };
    response.once("close", release);
    response.once("finish", release);
  };
  /** The access with which the tools of a user's coordinator act: that user's current state, null is the one access without sign-in. */
  const coordinatorSnapshot = (userId: string | null): AccessSnapshot => userId === null
    ? { enabled, user: enabled ? null : options.anonymousUser ?? null }
    : { enabled: true, user: passwords.get(userId)?.user ?? null };
  const close = (): void => {
    if (pendingSave) save();
    for (const tokenHash of sessions.keys()) invalidate(tokenHash);
  };
  return { enabled, snapshot, coordinatorSnapshot, handle, track, close };
};
