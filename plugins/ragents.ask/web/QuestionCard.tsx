import { CheckIcon, XIcon } from "lucide-react";
import { Button, Checkbox, Input } from "@ragents/web/ui";
import { useId, useRef, useState } from "react";
import type { AskQuestion, QuestionAnswer } from "../ask-payload";

export type QuestionRecord = { readonly answers: readonly QuestionAnswer[] } | { readonly closed: string };

interface Draft {
  readonly selected: readonly string[];
  readonly text: string;
}

const stack = "flex min-w-0 flex-col gap-2";
const questionClasses = "min-w-0 qsl:text-body wrap-anywhere [--spacing:4px]";
const optionClasses = "flex cursor-pointer items-start gap-2 rounded-[4px] border border-border-strong px-[calc(var(--spacing)*3-1px)] py-[calc(var(--spacing)*2-1px)] data-[selected=false]:hover:bg-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:-outline-offset-2 data-selected:border-ring data-selected:bg-selected data-selected:text-selected-foreground";

const answerOf = (draft: Draft): QuestionAnswer | undefined =>
  draft.text.trim() !== "" ? { text: draft.text.trim() } : draft.selected.length > 0 ? { selected: draft.selected } : undefined;

const answerText = (answer: QuestionAnswer): string => "text" in answer ? answer.text : answer.selected.join(", ");

const toggled = (selected: readonly string[], label: string): readonly string[] =>
  selected.includes(label) ? selected.filter((entry) => entry !== label) : [...selected, label];

function QuestionHead({ question, asker, quiet }: { question: AskQuestion; asker?: string; quiet?: boolean }) {
  return <div className="text-muted-foreground">
    {asker && <span className="mr-2">{asker}</span>}
    <span className="mr-2">{question.header}</span>
    <span className={quiet ? undefined : "font-semibold text-foreground"}>{question.question}</span>
  </div>;
}

export function QuestionCard({
  asker,
  questions,
  record,
  onAnswer,
  error,
}: {
  asker?: string;
  questions: readonly AskQuestion[];
  record?: QuestionRecord;
  onAnswer?: (answers: readonly QuestionAnswer[]) => void;
  error?: string;
}) {
  const groupId = useId();
  const navigating = useRef(false);
  const [drafts, setDrafts] = useState<readonly Draft[]>(() => questions.map(() => ({ selected: [], text: "" })));

  if (record) {
    return <div data-quassel="" className={`${questionClasses} flex flex-col gap-4`}>
      {questions.map((question, index) => (
        <div aria-label={question.header} className="flex flex-col gap-1" key={index} role="group">
          <QuestionHead asker={index === 0 ? asker : undefined} question={question} quiet />
          {"answers" in record
            ? <div className="flex items-start gap-2 whitespace-pre-wrap text-foreground" data-question="answered">
                <CheckIcon aria-label="Answered" className="h-[1lh] flex-none text-success" role="img" size={12} />
                {answerText(record.answers[index]!)}
              </div>
            : <div className="flex items-start gap-2 text-muted-foreground" data-question="closed">
                <XIcon aria-label="Closed" className="h-[1lh] flex-none" role="img" size={12} />
                {record.closed}
              </div>}
        </div>
      ))}
    </div>;
  }

  const answers = drafts.map(answerOf).filter((answer): answer is QuestionAnswer => answer !== undefined);
  const complete = answers.length === questions.length;
  const submit = () => {
    if (complete) onAnswer?.(answers);
  };
  const instant = questions.length === 1 && !questions[0]!.multiSelect;
  const update = (index: number, draft: Draft) =>
    setDrafts((previous) => previous.map((entry, at) => at === index ? draft : entry));

  return <div data-quassel="" className={`${questionClasses} ${stack}`}>
    {!onAnswer && <span className="text-muted-foreground">View only</span>}
    {questions.map((question, index) => {
      const draft = drafts[index]!;
      const options = question.options.map(({ label, description }) => {
        const name = description ? `${label} ${description}` : label;
        const text = <span className="min-w-0">
          <span className="font-medium">{label}</span>
          {description && <span className="ml-2 text-muted-foreground">{description}</span>}
        </span>;
        if (!onAnswer) return <li key={label}>{text}</li>;
        const selected = draft.selected.includes(label);
        const choose = () => update(index, { selected: question.multiSelect ? toggled(draft.selected, label) : [label], text: "" });
        return <label className={optionClasses} data-question="option" data-selected={selected} key={label}>
          {question.multiSelect
            ? <Checkbox aria-label={name} checked={selected} className="mt-0.5" onCheckedChange={choose} />
            : <input aria-label={name} checked={selected} name={`${groupId}-${index}`} onChange={choose} type="radio" value={label}
                className="mt-0.5 size-4 flex-none cursor-pointer appearance-none rounded-full border border-border-strong bg-background checked:border-primary checked:bg-primary focus-visible:outline-none forced-colors:appearance-auto"
                onClick={() => { if (instant && !navigating.current) onAnswer([{ selected: [label] }]); }}
                onKeyDown={(event) => {
                  // Native radio navigation clicks the next option without confirming it.
                  navigating.current = event.key.startsWith("Arrow");
                  if (event.key === "Enter" && !event.repeat) event.currentTarget.click();
                }}
                onKeyUp={() => { navigating.current = false; }} />}
          {text}
        </label>;
      });
      return <div aria-label={question.header} className={stack} key={index} role="group">
        <QuestionHead asker={index === 0 ? asker : undefined} question={question} />
        {!onAnswer ? <ul className="list-disc pl-6">{options}</ul>
          : question.multiSelect ? options
          : <div aria-label={question.question} className={stack} onPointerDown={() => { navigating.current = false; }} role="radiogroup">{options}</div>}
        {onAnswer && <Input
          aria-label={`Free answer: ${question.header}`}
          className="rounded-[4px]"
          onChange={(event) => update(index, { selected: [], text: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Enter") submit(); }}
          placeholder="... or answer freely"
          value={draft.text}
        />}
      </div>;
    })}
    {onAnswer && <Button className="self-start rounded-[4px]" disabled={!complete} onClick={submit} size="sm">
      {questions.length === 1 ? "Submit answer" : "Submit answers"}
    </Button>}
    {error && <p className="text-destructive" role="alert">{error}</p>}
  </div>;
}
