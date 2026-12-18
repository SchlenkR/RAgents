import { useState } from "react";
import type { EntryGuideContext } from "@ragents/web/PluginRegistry";
import { Button, Input, Textarea } from "@ragents/web/ui";

const formClass = "grid w-full min-w-0 gap-3 text-foreground";
const introClass = "text-muted-foreground";
const fieldClass = "grid min-w-0 gap-1 [&>span]:font-semibold";
const hintClass = "text-muted-foreground";
const actionsClass = "flex flex-wrap justify-end gap-1";

export function ConversationGuide({ onCancel, onComplete }: EntryGuideContext) {
  const [topic, setTopic] = useState("Should city centers become car-free?");
  const [rounds, setRounds] = useState("2");
  const count = Number(rounds);
  const valid = topic.trim().length > 0 && Number.isInteger(count) && count >= 1 && count <= 5;

  return (
    <form className={formClass} onSubmit={(event) => {
      event.preventDefault();
      if (valid) onComplete({ topic: topic.trim(), rounds: count });
    }}>
      <p className={introClass}>Three perspectives on one question. Your chat agent leads the round and summarizes the results.</p>
      <label className={fieldClass}>
        <span>What should the round talk about?</span>
        <Textarea autoFocus maxLength={160} onChange={(event) => setTopic(event.target.value)} required rows={3} value={topic} />
      </label>
      <div aria-label="Conversation partners" className="grid grid-cols-3 gap-4 max-sm:grid-cols-1 max-sm:gap-2">
        {[
          { name: "Mira", role: "Asks curious questions" },
          { name: "Jon", role: "Politely disagrees" },
          { name: "Ada", role: "Looks for common ground" },
        ].map((partner) => (
          <div className="grid gap-0.5" key={partner.name}>
            <strong>{partner.name}</strong>
            <span className="text-base text-muted-foreground">{partner.role}</span>
          </div>
        ))}
      </div>
      <label className={fieldClass}>
        <span>Rounds</span>
        <Input className="max-w-25" max={5} min={1} onChange={(event) => setRounds(event.target.value)} required step={1} type="number" value={rounds} />
        <small className={hintClass}>1 to 5 rounds, with one contribution per person and round.</small>
      </label>
      <div className={actionsClass}>
        <Button onClick={onCancel} variant="outline">Cancel</Button>
        <Button disabled={!valid} type="submit">Start conversation</Button>
      </div>
    </form>
  );
}

export function SharedBoardGuide({ onCancel, onComplete }: EntryGuideContext) {
  const [title, setTitle] = useState("Ideas for our team breakfast");
  const [firstEntry, setFirstEntry] = useState("Everyone brings something from their favorite cuisine.");
  const valid = title.trim().length > 0 && firstEntry.trim().length > 0;

  return (
    <form className={formClass} onSubmit={(event) => {
      event.preventDefault();
      if (valid) onComplete({ title: title.trim(), firstEntry: firstEntry.trim() });
    }}>
      <p className={introClass}>Collects ideas, questions, or tasks in one place. You add to the list in its view, the list helper through its tool.</p>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="grid min-w-0 gap-3">
          <label className={fieldClass}>
            <span>What do you want to collect?</span>
            <Input autoFocus maxLength={160} onChange={(event) => setTitle(event.target.value)} required value={title} />
          </label>
          <label className={fieldClass}>
            <span>First entry</span>
            <Textarea maxLength={2000} onChange={(event) => setFirstEntry(event.target.value)} required rows={5} value={firstEntry} />
          </label>
        </div>
        <aside aria-label="Collection board preview" className="min-w-0 p-2 [overflow-wrap:anywhere]">
          <h3 className="mb-3 font-semibold">{title.trim() || "Collection title"}</h3>
          <ol className="list-decimal pl-6 whitespace-pre-wrap"><li>{firstEntry.trim() || "Your first entry"}</li></ol>
        </aside>
      </div>
      <div className={actionsClass}>
        <Button onClick={onCancel} variant="outline">Cancel</Button>
        <Button disabled={!valid} type="submit">Start collection board</Button>
      </div>
    </form>
  );
}
