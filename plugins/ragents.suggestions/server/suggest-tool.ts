import { Type } from "typebox";
import { defineRunFunction, defineToolAvailability, type RunFunction } from "@ragents/engine";
import { suggestionSchema } from "../contract.js";

export const SUGGEST_REPLIES = "suggest_replies";

const primary = defineToolAvailability({
  availability: "conditional", availabilityDetail: "Available to the primary actor whose answer appears in the run chat.",
}, (actor, view) => actor.id === view.primaryActorId);

export const createSuggestTool = (maxCount: number): RunFunction => defineRunFunction({
  name: SUGGEST_REPLIES,
  label: "Suggested replies",
  description: "Offer short follow-up messages the user could send next, each as a plain string. Call once as the only tool alongside your final answer to end the turn.",
  schema: Type.Object({
    suggestions: Type.Array(suggestionSchema, {
      minItems: 1, maxItems: maxCount, description: "Distinct next messages in display order, each written from the user's perspective",
    }),
  }, { additionalProperties: false }),
  resultSchema: Type.Null(),
  available: primary,
  endsTurn: () => true,
  run: (_scope, _toolCallId, { suggestions }) => {
    for (const [index, text] of suggestions.entries()) {
      if (!/[\p{L}\p{N}]/u.test(text)) {
        throw new Error(`suggestions.${index} must contain a letter or digit.`);
      }
      if (/[\r\n\v\f\u0085\u2028\u2029]/u.test(text)) {
        throw new Error(`suggestions.${index} must fit on one line.`);
      }
    }
    return null;
  },
});
