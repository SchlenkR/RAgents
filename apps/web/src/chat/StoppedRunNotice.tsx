import { ComposerNotice } from "./ComposerNotice";
import { runStopped, stoppedRunText } from "./chat-target";

export function StoppedRunNotice({ runId, view }: { runId: string; view: unknown }) {
  const stopped = runStopped(view, runId);
  return stopped ? <ComposerNotice message={stoppedRunText(stopped.waiting)} /> : null;
}
