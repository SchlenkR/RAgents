import { ListTodoIcon } from "lucide-react";
import { runViewFrom } from "@ragents/web/run-view";
import type { WebPlugin } from "@ragents/web/PluginRegistry";
import { TodoBadge, TodoPanel } from "./TodoPanel";
import { TodoSection } from "./TodoSection";
import { runTodos } from "./todo-lists";

export const webPlugin: WebPlugin = {
  id: "ragents.todo",
  needsRunView: true,
  cardSections: [{
    id: "ragents.todo.items",
    order: 200,
    Section: TodoSection,
  }],
  workspaceTabs: [{
    id: "ragents.todo.lists",
    label: "To-do",
    order: 900,
    Icon: ListTodoIcon,
    Panel: TodoPanel,
    Badge: TodoBadge,
    available: (session) => runTodos(runViewFrom(session.runView)).length > 0,
  }],
};
