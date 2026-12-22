import { useChatBarEntry } from "@schlenkr/quassel";
import { CheckIcon, CircleCheckIcon, CircleIcon, XIcon } from "lucide-react";
import { Button, Input, InteractiveItem, Tabs, TabsContent, TabsList, TabsTrigger } from "@ragents/web/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { AskQuestion, QuestionAnswer } from "../ask-payload";

export type QuestionRecord = { readonly answers: readonly QuestionAnswer[] } | { readonly closed: string };

interface Draft {
  readonly selected: readonly string[];
  readonly text: string;
}

const stack = "flex min-w-0 flex-col gap-2";
const questionClasses = "min-w-0 qsl:text-body wrap-anywhere [--spacing:4px]";
const rowClasses = "grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 border border-transparent px-3";
const numberClasses = "text-right tabular-nums text-muted-foreground in-data-[selected=true]:text-inherit";

const answerOf = (draft: Draft): QuestionAnswer | undefined =>
  draft.text.trim() !== "" ? { text: draft.text.trim() } : draft.selected.length > 0 ? { selected: draft.selected } : undefined;

const answerText = (answer: QuestionAnswer): string => "text" in answer ? answer.text : answer.selected.join(", ");

const toggled = (selected: readonly string[], label: string): readonly string[] =>
  selected.includes(label) ? selected.filter((entry) => entry !== label) : [...selected, label];

const choiceInputs: readonly string[] = ["radio", "checkbox", "button", "submit", "reset"];

const typesText = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
  || (target instanceof HTMLInputElement && !choiceInputs.includes(target.type))
  || (target instanceof HTMLElement && target.isContentEditable);

function QuestionHead({ question, asker, quiet, withHeader }: { question: AskQuestion; asker?: string; quiet?: boolean; withHeader: boolean }) {
  return <div className="text-muted-foreground">
    {asker && <span className="mr-2">{asker}</span>}
    {withHeader && <span className="mr-2">{question.header}</span>}
    <span className={quiet ? undefined : "font-semibold text-foreground"}>{question.question}</span>
  </div>;
}

function Record({ asker, questions, record }: { asker?: string; questions: readonly AskQuestion[]; record: QuestionRecord }) {
  return <div data-quassel="" className={`${questionClasses} flex flex-col gap-4`}>
    {questions.map((question, index) => (
      <div aria-label={question.header} className="flex flex-col gap-1" key={index} role="group">
        <QuestionHead asker={index === 0 ? asker : undefined} question={question} quiet withHeader />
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

function ReadOnly({ asker, questions }: { asker?: string; questions: readonly AskQuestion[] }) {
  return <div data-quassel="" className={`${questionClasses} ${stack}`}>
    <span className="text-muted-foreground">View only</span>
    {questions.map((question, index) => (
      <div aria-label={question.header} className={stack} key={index} role="group">
        <QuestionHead asker={index === 0 ? asker : undefined} question={question} withHeader />
        <ul className="list-disc pl-6">
          {question.options.map(({ label, description }) => <li key={label}>
            <span className="min-w-0">
              <span className="font-medium">{label}</span>
              {description && <span className="ml-2 text-muted-foreground">{description}</span>}
            </span>
          </li>)}
        </ul>
      </div>
    ))}
  </div>;
}

function Form({
  asker,
  questions,
  onAnswer,
  error,
}: {
  asker?: string;
  questions: readonly AskQuestion[];
  onAnswer: (answers: readonly QuestionAnswer[]) => void;
  error?: string;
}) {
  const groupId = useId();
  const bar = useChatBarEntry();
  const root = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<readonly Draft[]>(() => questions.map(() => ({ selected: [], text: "" })));
  const [at, setAt] = useState(0);
  const several = questions.length > 1;
  const last = at === questions.length - 1;
  const answers = drafts.map(answerOf);
  const given = answers.filter((answer): answer is QuestionAnswer => answer !== undefined);
  const complete = given.length === questions.length;
  const update = (index: number, draft: Draft) =>
    setDrafts((previous) => previous.map((entry, position) => position === index ? draft : entry));
  const advance = () => {
    if (!last && answers[at] !== undefined) setAt(at + 1);
    else if (last && complete) onAnswer(given);
  };
  const open = bar?.open === true;
  const pickable = questions[at]!;

  useEffect(() => {
    if (!open || pickable.multiSelect) return;
    const pick = (event: KeyboardEvent) => {
      const option = pickable.options[Number(event.key) - 1];
      if (option === undefined || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || typesText(event.target)) return;
      if (root.current?.checkVisibility?.() === false) return;
      event.preventDefault();
      setDrafts((previous) => previous.map((entry, position) => position === at ? { selected: [option.label], text: "" } : entry));
    };
    document.addEventListener("keydown", pick);
    return () => document.removeEventListener("keydown", pick);
  }, [open, pickable, at]);

  const panel = (question: AskQuestion, index: number) => {
    const draft = drafts[index]!;
    return <>
      <div className="font-semibold">{!several && <span className="mr-2 font-normal text-muted-foreground">{question.header}</span>}<span>{question.question}</span></div>
      <div aria-label={question.multiSelect ? undefined : question.question} className="grid gap-1" role={question.multiSelect ? undefined : "radiogroup"}>
        {question.options.map(({ label, description }, position) => {
          const selected = draft.selected.includes(label);
          const choose = () => update(index, { selected: question.multiSelect ? toggled(draft.selected, label) : [label], text: "" });
          return <InteractiveItem className={`${rowClasses} relative rounded-lg py-1`} data-question="option" data-selected={selected} key={label} render={<label />}>
            <input
              aria-label={description ? `${label} ${description}` : label}
              checked={selected}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              name={`${groupId}-${index}`}
              onChange={choose}
              type={question.multiSelect ? "checkbox" : "radio"}
              value={label}
            />
            <span aria-hidden className={numberClasses}>{position + 1}</span>
            <span className="min-w-0 font-semibold">{label}</span>
            {description && <span className="col-start-2 text-muted-foreground in-data-[selected=true]:text-inherit">{description}</span>}
          </InteractiveItem>;
        })}
        <label className={`${rowClasses} items-center`} data-question="free">
          <span aria-hidden className={numberClasses}>{question.options.length + 1}</span>
          <Input
            aria-label={`Free answer: ${question.header}`}
            onChange={(event) => update(index, { selected: [], text: event.target.value })}
            onKeyDown={(event) => { if (event.key === "Enter") advance(); }}
            placeholder="Other answer ..."
            value={draft.text}
          />
        </label>
      </div>
    </>;
  };

  return <div className={`${questionClasses} ${stack}`} data-quassel="" data-question="form" ref={root}>
    {asker && <span className="text-muted-foreground">{asker}</span>}
    {several
      ? <Tabs onValueChange={(value) => setAt(Number(value))} value={at}>
          <div className="-mt-1 border-b border-border-soft">
            <TabsList activateOnFocus aria-label="Questions" className="max-w-full">
              {questions.map((question, index) => (
                <TabsTrigger className="min-w-0" key={index} value={index}>
                  {answers[index] === undefined ? <CircleIcon aria-label="Open" className="size-3.5 flex-none" role="img" /> : <CircleCheckIcon aria-label="Answered" className="size-3.5 flex-none text-success" role="img" />}
                  <span className="truncate">{question.header}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {questions.map((question, index) => <TabsContent className={stack} keepMounted key={index} tabIndex={-1} value={index}>{panel(question, index)}</TabsContent>)}
        </Tabs>
      : <div aria-label={questions[0]!.header} className={stack} role="group">{panel(questions[0]!, 0)}</div>}
    {error && <p className="text-destructive" role="alert">{error}</p>}
    <div className="flex justify-end">
      <Button disabled={last ? !complete : answers[at] === undefined} onClick={advance} size="sm">{last ? "Submit" : "Next"}</Button>
    </div>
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
  if (record) return <Record asker={asker} questions={questions} record={record} />;
  if (!onAnswer) return <ReadOnly asker={asker} questions={questions} />;
  return <Form asker={asker} error={error} onAnswer={onAnswer} questions={questions} />;
}
