import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export function loginSessionTtlMs(days = "30"): number {
  const duration = Number(days) * 86_400_000;
  if (!Number.isFinite(duration) || duration < 1000 || duration > Number.MAX_SAFE_INTEGER - Date.now())
    throw new Error("LOGIN_SESSION_DAYS must be a positive number of days equivalent to at least one second");
  return Math.round(duration);
}

interface StoredSession {
  readonly tokenHash: string;
  readonly userId: string;
  readonly lastUsedAt: number;
  readonly expiresAt: number;
}

interface SessionFile {
  readonly salt: string;
  readonly sessions: readonly (StoredSession & { signature: string })[];
}

const signature = (key: Buffer, { tokenHash, userId, lastUsedAt, expiresAt }: StoredSession): string =>
  createHmac("sha256", key).update(JSON.stringify([tokenHash, userId, lastUsedAt, expiresAt])).digest("hex");

export function loginSessionStore(dataDir: string, cookieName: string) {
  const directory = path.join(dataDir, "login-sessions");
  const file = path.join(directory, `${cookieName}.json`);
  const stored: SessionFile = existsSync(file) ? JSON.parse(readFileSync(file, "utf8"))
    : { salt: randomBytes(32).toString("hex"), sessions: [] };
  if (!/^[a-f0-9]{64}$/.test(stored.salt) || !Array.isArray(stored.sessions)) throw new Error(`Invalid sign-in file: ${file}`);
  const save = (sessions: readonly StoredSession[], keyFor: (userId: string) => Buffer): void => {
    const records = sessions.map((session) => ({ ...session, signature: signature(keyFor(session.userId), session) }));
    const temporary = `${file}.${randomUUID()}.tmp`;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(temporary, JSON.stringify({ salt: stored.salt, sessions: records }), { flag: "wx", mode: 0o600 });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
  };
  return {
    salt: stored.salt,
    sessions: stored.sessions,
    valid: (entry: SessionFile["sessions"][number], key: Buffer) => entry.signature === signature(key, entry),
    save,
  };
}
