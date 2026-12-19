import { useMemo, type ReactNode } from "react";
import { QuasselProvider } from "@schlenkr/quassel";
import type { RunUrlResolver } from "../PluginRegistry";

/** Inside a run, Markdown addresses go through the profile's resolver for that run; without one they stay as written. */
export function RunUrls({ children, resolve, runId }: { children: ReactNode; resolve: RunUrlResolver | undefined; runId: string }) {
  const resolveUrl = useMemo(() => resolve && ((url: string) => resolve(runId, url)), [resolve, runId]);
  return <QuasselProvider resolveUrl={resolveUrl}>{children}</QuasselProvider>;
}
