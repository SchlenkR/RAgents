import { useChatBarEntry } from "@schlenkr/quassel";
import { CheckIcon, CircleCheckIcon, CircleIcon, XIcon } from "lucide-react";
import { Button } from "@ragents/web/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { AskQuestion, QuestionAnswer } from "../ask-payload";

export type QuestionRecord = { readonly answers: readonly QuestionAnswer[] } | { readonly closed: string };

interface Draft {
  readonly selected: readonly string[];
  readonly text: string;
}

const stack = "flex min-w-0 flex-col gap-2";
const questionClasses = "min-w-0 qsl:text-body wrap-anywhere [--spacing:4px]";
const rowClasses = "relative grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 rounded-[6px] border border-transparent px-3 py-1 hover:bg-secondary has-[:focus-visible]:bg-secondary has-[:focus-visible]:shadow-[inset_0_-2px_0_var(--muted-foreground)] data-[selected=true]:border-selected-border data-[selected=true]:bg-selected data-[selected=true]:text-selected-foreground";
const tabClasses = "flex h-7 min-w-0 cursor-pointer items-center gap-2 border-b-2 border-transparent px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:bg-secondary aria-selected:border-primary aria-selected:text-foreground";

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

  const moveTab = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + questions.length) % questions.length;
    setAt(next);
    root.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };

  return <div className={`${questionClasses} ${stack}`} data-quassel="" data-question="form" ref={root}>
    {asker && <span className="text-muted-foreground">{asker}</span>}
    {several && <div aria-label="Questions" className="-mt-1 flex gap-0.5 border-b border-border-soft" role="tablist">
      {questions.map((question, index) => (
        <button
          aria-controls={`${groupId}-panel-${index}`}
          aria-selected={index === at}
          className={tabClasses}
          data-tab={index}
          id={`${groupId}-tab-${index}`}
          key={index}
          onClick={() => setAt(index)}
          onKeyDown={(event) => moveTab(event, index)}
          role="tab"
          tabIndex={index === at ? 0 : -1}
          type="button"
        >
          {answers[index] === undefined ? <CircleIcon aria-label="Open" className="size-3.5 flex-none" role="img" /> : <CircleCheckIcon aria-label="Answered" className="size-3.5 flex-none text-success" role="img" />}
          <span className="truncate">{question.header}</span>
        </button>
      ))}
    </div>}
    {questions.map((question, index) => {
      const draft = drafts[index]!;
      const name = `${groupId}-${index}`;
      return <div
        aria-label={several ? undefined : question.header}
        aria-labelledby={several ? `${groupId}-tab-${index}` : undefined}
        className={stack}
        hidden={index !== at}
        id={`${groupId}-panel-${index}`}
        key={index}
        role={several ? "tabpanel" : "group"}
      >
        <div className="font-semibold">{!several && <span className="mr-2 font-normal text-muted-foreground">{question.header}</span>}<span>{question.question}</span></div>
        <div aria-label={question.multiSelect ? undefined : question.question} className="grid gap-1" role={question.multiSelect ? undefined : "radiogroup"}>
          {question.options.map(({ label, description }, position) => {
            const selected = draft.selected.includes(label);
            const choose = () => update(index, { selected: question.multiSelect ? toggled(draft.selected, label) : [label], text: "" });
            return <label className={`${rowClasses} cursor-pointer`} data-question="option" data-selected={selected} key={label}>
              <input
                aria-label={description ? `${label} ${description}` : label}
                checked={selected}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
                name={name}
                onChange={choose}
                type={question.multiSelect ? "checkbox" : "radio"}
                value={label}
              />
              <span aria-hidden className="text-right tabular-nums text-muted-foreground in-data-[selected=true]:text-inherit">{position + 1}</span>
              <span className="min-w-0 font-semibold">{label}</span>
              {description && <span className="col-start-2 text-muted-foreground in-data-[selected=true]:text-inherit">{description}</span>}
            </label>;
          })}
          <label className={rowClasses} data-question="free" data-selected={draft.text.trim() !== ""}>
            <span aria-hidden className="text-right tabular-nums text-muted-foreground in-data-[selected=true]:text-inherit">{question.options.length + 1}</span>
            <input
              aria-label={`Free answer: ${question.header}`}
              className="min-w-0 bg-transparent outline-none placeholder:text-muted-foreground"
              onChange={(event) => update(index, { selected: [], text: event.target.value })}
              onKeyDown={(event) => { if (event.key === "Enter") advance(); }}
              placeholder="Other answer ..."
              value={draft.text}
            />
          </label>
        </div>
      </div>;
    })}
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
