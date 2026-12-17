import { processAlive } from "@ragents/engine/src/runtime/owner-lock.ts";
export { processAlive };

const CHECK_INTERVAL_MS = 5_000;

export interface ParentWatch {
  readonly parentPid: string | undefined;
  readonly onGone: (pid: number) => void;
  /** Tests only: the liveness check and the watcher's interval. */
  readonly alive?: (pid: number) => boolean;
  readonly intervalMs?: number;
}

/** Ends the host as soon as the process from RAGENTS_PARENT_PID disappears; without the variable there is no watcher. */
export const watchParentProcess = (watch: ParentWatch): (() => void) | undefined => {
  const given = watch.parentPid;
  if (given === undefined) return undefined;
  if (!/^\d+$/.test(given) || !Number.isSafeInteger(Number(given)) || Number(given) <= 0) {
    throw new Error(`RAGENTS_PARENT_PID names the caller's process id; ${JSON.stringify(given)} is not a positive integer.`);
  }
  const pid = Number(given);
  const alive = watch.alive ?? processAlive;
  const timer = setInterval(() => {
    if (alive(pid)) return;
    clearInterval(timer);
    watch.onGone(pid);
  }, watch.intervalMs ?? CHECK_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};
