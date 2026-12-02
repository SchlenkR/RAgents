import { Type } from "typebox";
import { defineOperation } from "@ragents/engine/src/rpc/contract";

export const MAX_SUGGESTIONS = 4;
export const suggestionSchema = Type.String({
  minLength: 1, maxLength: 120, description: "One short sentence in the user's own voice and language, ready to send",
});

export const suggestionsContracts = {
  current: defineOperation({
    id: "ragents.suggestions.current",
    description: "Read the suggested replies for the latest finished turn. Refresh on the ragents.run channel. Rights as for reading the run.",
    input: Type.Object({ runId: Type.String({ minLength: 1, maxLength: 64, description: "Run id" }) }, { additionalProperties: false }),
    result: Type.Object({ suggestions: Type.Array(suggestionSchema, { maxItems: MAX_SUGGESTIONS }) }, { additionalProperties: false }),
  }),
};
