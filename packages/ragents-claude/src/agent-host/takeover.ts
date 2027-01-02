import type { Answer, Question } from "@ragents/ahp";
import type { SessionHolder } from "../session-holders.ts";

const TAKE_OVER = "Take over";

/** Claude Code in a terminal ends cleanly when asked to; Windows has no such request, only the hard end. */
export const canTakeOver = ({ entrypoint }: SessionHolder): boolean => entrypoint === "cli" && process.platform !== "win32";

export const takeoverQuestion = ({ pid, isBusy }: SessionHolder): Question => ({
  title: "Session open in a terminal",
  text: isBusy
    ? `Claude Code is at work on this session in a terminal, process ${pid}. Taking over ends it there and cuts off its current turn; the unfinished answer is lost.`
    : `This session is open in a terminal, process ${pid}. Taking over ends Claude Code there.`,
  options: [
    { label: TAKE_OVER, description: "End Claude Code in the terminal and send the message here" },
    { label: "Do not send", description: "Leave the session in the terminal" },
  ],
  multiple: false,
  freeText: false,
});

export const isAgreed = (answers: readonly Answer[] | "dismissed"): boolean =>
  answers !== "dismissed" && answers.some((answer) => "selected" in answer && answer.selected.includes(TAKE_OVER));
