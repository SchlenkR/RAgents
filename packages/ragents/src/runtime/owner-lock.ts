import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, rmdirSync, lstatSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { errorCode, syncDirectory } from "./durable-fs.ts";

export const processAlive = (pid: number) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return errorCode(error) === "EPERM";
    }
};

const processStart = (pid: number): string | undefined => {
    try {
        if (process.platform === "linux") {
            const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
            return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
        }
        if (process.platform === "darwin")
            return execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], {
                encoding: "utf8", timeout: 500, stdio: "pipe", env: { LC_ALL: "C" },
            }).trim() || undefined;
    } catch {
        // Process details are optional on restricted systems.
    }
    return undefined;
};

export class LockBusy extends Error {}

let ownStart: string | undefined;

const inspectOwner = (file: string, staleAfter: number) => {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    let owner: { pid?: number; startedAt?: string; hostname?: string; heartbeatAt?: string; processStart?: string } | undefined;
    try {
        if (stat.isFile()) owner = JSON.parse(readFileSync(file, "utf8"));
    } catch {
        // A crash during creation can leave a partial owner.
    }
    const pid = owner?.pid ?? 0;
    const local = !owner?.hostname || owner.hostname === hostname();
    const validPid = Number.isSafeInteger(pid) && pid > 0;
    const who = `process ${validPid ? pid : "unknown"}${local ? "" : ` on ${owner?.hostname}`}`;
    if (validPid && local) {
        if (!processAlive(pid)) return `${who} is no longer alive`;
        const start = owner?.processStart && processStart(pid);
        if (start && start !== owner?.processStart) return `${who} has a different start time`;
    }
    const beat = typeof owner?.heartbeatAt === "string" ? Date.parse(owner.heartbeatAt) : NaN;
    const age = Date.now() - (Number.isFinite(beat) && beat <= Date.now() ? beat : stat.mtimeMs);
    if (age > staleAfter) return `${who} without heartbeat for ${Math.round(age / 1000)} s`;
    throw new LockBusy(validPid
        ? `Another runtime ${who} (started ${owner?.startedAt ?? stat.birthtime.toISOString()}) already owns ${dirname(file)}. Find PID ${pid} in ragents hosts or the system process monitor and close its window or stop that host.`
        : `The owner of ${dirname(file)} is incomplete. Retry after ${Math.ceil(staleAfter / 1000)} seconds.`);
};

const removeEmpty = (folder: string) => {
    try {
        rmdirSync(folder);
    } catch (error) {
        if (errorCode(error) !== "ENOENT" && errorCode(error) !== "ENOTEMPTY") throw error;
    }
};

const claim = (folder: string, staleAfter: number, notice: (message: string) => void) => {
    try {
        mkdirSync(folder, { mode: 0o700 });
        return;
    } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
    }
    const directory = lstatSync(folder);
    if (!directory.isDirectory()) throw new Error(`Expected a lock directory at ${folder}.`);
    const entries = readdirSync(folder);
    if (!entries.length && Date.now() - directory.mtimeMs <= staleAfter)
        throw new LockBusy(`Another runtime is acquiring ${folder}. Retry shortly.`);
    let busy;
    for (const entry of entries) {
        const file = join(folder, entry);
        try {
            const reason = inspectOwner(file, staleAfter);
            if (!reason) continue;
            unlinkSync(file);
            notice(`Removed stale lock owner ${file}: ${reason}.`);
        } catch (error) {
            if (error instanceof LockBusy) busy = error;
            else if (errorCode(error) !== "ENOENT") throw error;
        }
    }
    if (busy) throw busy;
    removeEmpty(folder);
    try {
        mkdirSync(folder, { mode: 0o700 });
    } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
        throw new LockBusy(`Another runtime already owns ${folder}.`);
    }
};

export const ownerLock = (folder: string, notice: (message: string) => void = console.warn, interval = 5_000, staleAfter = 30_000) => {
    const token = randomUUID();
    const file = join(folder, `owner-${token}.json`);
    const owner = { token, pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), processStart: ownStart ??= processStart(process.pid) };
    claim(folder, staleAfter, notice);
    const descriptor = openSync(file, "wx", 0o600);
    const beat = () => writeSync(descriptor, JSON.stringify({ ...owner, heartbeatAt: new Date().toISOString() }) + "\n", 0, "utf8");
    let closed = false;
    const release = () => {
        if (closed) return;
        closed = true;
        closeSync(descriptor);
        try {
            unlinkSync(file);
            removeEmpty(folder);
        } catch (error) {
            if (errorCode(error) !== "ENOENT") throw error;
        }
    };
    try {
        if (readdirSync(folder).length !== 1) throw new LockBusy(`Another runtime is acquiring ${folder}.`);
        beat();
        fsyncSync(descriptor);
        syncDirectory(folder);
        syncDirectory(dirname(folder));
    } catch (error) {
        release();
        throw error;
    }
    const held = () => !closed && existsSync(file);
    const timer = setInterval(() => {
        if (held()) return beat();
        clearInterval(timer);
        release();
        notice(`The lock ${file} was removed from outside. This owner no longer accepts writes.`);
    }, interval);
    timer.unref();
    return { held, release: () => { clearInterval(timer); release(); } };
};
