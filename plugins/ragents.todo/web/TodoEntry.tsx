import { ListTodoIcon } from "lucide-react";
import { runViewFrom } from "@ragents/web/run-view";
import type { InputBarEntry, InputBarEntryContext } from "@ragents/web/PluginRegistry";
import { TodoList } from "./TodoList";
import { actorTodos, openCount } from "./todo-lists";

export function todoEntry({ actorId, session }: InputBarEntryContext): InputBarEntry | undefined {
  const view = runViewFrom(session.runView);
  const todos = view ? actorTodos(view, actorId) : [];
  if (todos.length === 0) return undefined;

  return {
    icon: <ListTodoIcon />,
    label: "To-do",
    count: `${todos.length - openCount(todos)}/${todos.length}`,
    summary: todos.find((todo) => todo.status === "in_progress")?.activeForm,
    content: <TodoList todos={todos} />,
  };
}
