import type { Answers, Question } from "./events.ts";
import { objectFrom, objectsFrom, textFrom, textsFrom, type JsonObject } from "./json.ts";

export const QUESTION_TOOL = "AskUserQuestion";

export const questionsFrom = (input: JsonObject): readonly Question[] =>
  objectsFrom(input.questions).map((question) => ({
    text: textFrom(question.question) ?? "",
    header: textFrom(question.header) ?? "",
    options: objectsFrom(question.options).map((option) => ({ label: textFrom(option.label) ?? "", description: textFrom(option.description) ?? "" })),
    multiple: question.multiSelect === true,
  }));

export const answersFrom = (value: unknown): Answers | undefined => {
  const answers = Object.entries(objectFrom(value)).map(([question, answer]) => [question, textFrom(answer) ?? textsFrom(answer).join(", ")]);
  return answers.length ? Object.fromEntries(answers) : undefined;
};
