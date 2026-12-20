import { runActorFrom, runViewFrom } from "@ragents/web/run-view";
import type { CardSectionContext } from "@ragents/web/PluginRegistry";
import { TodoList } from "./TodoList";
import { actorTodos } from "./todo-lists";

const MAX_ITEMS = 12;

export function TodoSection({ actor, session }: CardSectionContext) {
  const view = runViewFrom(session.runView);
  if (!view) return null;
  const todos = actorTodos(view, runActorFrom(actor).id);

  return todos.length > 0 ? <TodoList label="To-do" limit={MAX_ITEMS} todos={todos} /> : null;
}
