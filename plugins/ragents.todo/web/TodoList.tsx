import { CheckIcon } from "lucide-react";
import type { TodoItem } from "../contract";
import { openCount } from "./todo-lists";
import { SectionLabel } from "@ragents/web/ui";

const markerOf = (todo: TodoItem) => todo.status === "in_progress" ? "active" : todo.status;
const textOf = (todo: TodoItem) => todo.status === "in_progress" ? todo.activeForm : todo.content;

const markerClass = "grid size-[15px] mt-px place-items-center rounded-full border-[1.5px] border-foreground/55 text-sm not-italic"
  + " in-data-[status=active]:border-primary in-data-[status=active]:bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))]"
  + " in-data-[status=completed]:border-success in-data-[status=completed]:bg-success";

export function TodoList({ label, limit, todos }: { label: string; limit?: number; todos: readonly TodoItem[] }) {
  const shown = todos.slice(0, limit);

  return (
    <section className="grid gap-1">
      <SectionLabel>
        <span>{label}</span>
        <small>{todos.length - openCount(todos)}/{todos.length}</small>
      </SectionLabel>
      <ul className="grid list-none">
        {shown.map((todo, index) => (
          <li className="grid grid-cols-[15px_minmax(0,1fr)] items-start gap-2 py-0.5"
            data-status={markerOf(todo)} key={`${index}:${todo.content}`}>
            <i aria-hidden className={markerClass}>{todo.status === "completed" && <CheckIcon className="size-[11px] text-card" strokeWidth={4} />}</i>
            <span className="wrap-anywhere in-data-[status=completed]:text-muted-foreground" aria-label={todo.content}>{textOf(todo)}</span>
          </li>
        ))}
      </ul>
      {todos.length > shown.length && <small className="pl-0.5 text-sm text-muted-foreground">+{todos.length - shown.length} more</small>}
    </section>
  );
}
