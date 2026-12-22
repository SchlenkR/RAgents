import type { Answer, Question as ShownQuestion } from "@ragents/ahp";
import type { Answers, Question } from "../events.ts";

const SEPARATOR = ", ";

export const shownQuestions = (questions: readonly Question[]): readonly ShownQuestion[] =>
  questions.map(({ header, text, options, multiple }) => ({ title: header, text, options, multiple, freeText: true }));

export const givenAnswers = (questions: readonly Question[], answers: readonly Answer[]): Answers =>
  Object.fromEntries(questions.map(({ text }, index) => {
    const answer = answers[index]!;
    return [text, "text" in answer ? answer.text : answer.selected.join(SEPARATOR)];
  }));

export const shownAnswers = (questions: readonly Question[], answers: Answers): readonly Answer[] =>
  questions.map(({ text, options, multiple }) => {
    const answer = answers[text] ?? "";
    const isLabel = (value: string) => options.some(({ label }) => label === value);
    const selected = multiple && !isLabel(answer) ? answer.split(SEPARATOR) : [answer];
    return selected.every(isLabel) ? { selected } : { text: answer };
  });
