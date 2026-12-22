import type { Answer, Question } from "@ragents/ahp";
import type { ChatEvent } from "@schlenkr/quassel/events";
import type { RpcClient } from "@ragents/rpc-client";
import { ASK_PLUGIN_ID, askPayloadOf, storedAnswersOf, supersedingInputOf } from "../../plugins/ragents.ask/ask-payload.ts";
import { askContracts } from "../../plugins/ragents.ask/contract.ts";
import { isWorkspaceAccessRequest, isWorkspaceStoppedCall, workspaceContracts, WORKSPACE_PLUGIN_ID } from "../../plugins/ragents.workspace/contract.ts";

type ActionEvent = Extract<ChatEvent, { kind: "action" }>;
type ResolvedEvent = Extract<ChatEvent, { kind: "action-resolved" }>;

/** An action of a run that the user can decide as a question. */
export interface OpenQuestion {
  readonly questions: readonly Question[];
  answer(rpc: RpcClient, runId: string, answers: readonly Answer[] | "dismissed"): Promise<void>;
  /** The answers of an approved action, wherever they were given. */
  answersOf(result: unknown): readonly Answer[];
}

const ACCESS_CHOICES = { allow: "Allow", "allow-folder": "Allow the folder", deny: "Deny" } as const;
type AccessDecision = keyof typeof ACCESS_CHOICES;

const accessQuestion = (actionId: string, title: string, text: string, decisions: readonly AccessDecision[]): OpenQuestion => ({
  questions: [{ title, text, options: decisions.map((decision) => ({ label: ACCESS_CHOICES[decision] })), multiple: false, freeText: false }],
  answer: async (rpc, runId, answers) => {
    const [answer] = answers === "dismissed" ? [{ selected: [ACCESS_CHOICES.deny] }] : answers;
    const label = answer && "selected" in answer ? answer.selected[0] : undefined;
    const decision = decisions.find((decision) => ACCESS_CHOICES[decision] === label);
    if (!decision) throw new Error("Choose one of the offered decisions.");
    await rpc.call(workspaceContracts.answerAccess, { runId, actionId, decision });
  },
  answersOf: (result) => [{ selected: [ACCESS_CHOICES[(result as { decision?: unknown } | null)?.decision === "allow-folder" ? "allow-folder" : "allow"]] }],
});

export const openQuestionOf = ({ actionId, owner, payload }: ActionEvent): OpenQuestion | undefined => {
  if (owner === ASK_PLUGIN_ID) {
    const { questions } = askPayloadOf(payload);
    return {
      questions: questions.map(({ header, question, options, multiSelect }) => ({ title: header, text: question, options, multiple: multiSelect, freeText: true })),
      answer: async (rpc, runId, answers) => {
        await rpc.call(askContracts.answer, { runId, actionId, ...answers === "dismissed" ? { dismiss: true }
          : { answers: answers.map((answer) => "text" in answer ? { text: answer.text } : { selected: [...answer.selected] }) } });
      },
      answersOf: (result) => storedAnswersOf(questions, result),
    };
  }
  if (owner === WORKSPACE_PLUGIN_ID && isWorkspaceAccessRequest(payload)) {
    return accessQuestion(actionId, "Access request", `Allow the agent to ${payload.access} ${payload.path}? ${payload.reason}`, payload.file ? ["allow", "allow-folder", "deny"] : ["allow", "deny"]);
  }
  if (owner === WORKSPACE_PLUGIN_ID && isWorkspaceStoppedCall(payload)) {
    return accessQuestion(actionId, "Stopped call", [`Allow this call of ${payload.tool} once?`, ...payload.call.map(({ name, text }) => `${name}: ${text}`)].join("\n"), ["allow", "deny"]);
  }
  return undefined;
};

/** Whether a message of the user closed the question; that message then starts the next turn. */
export const isSuperseded = ({ result }: ResolvedEvent): boolean =>
  supersedingInputOf(result) !== undefined || (result as { superseded?: unknown } | null)?.superseded === true;
