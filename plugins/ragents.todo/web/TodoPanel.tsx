import { actorAddress, runViewFrom } from "@ragents/web/run-view";
import type { WorkspaceTabContext } from "@ragents/web/PluginRegistry";
import { Badge } from "@ragents/web/ui";
import { TodoList } from "./TodoList";
import { openCount, runTodos } from "./todo-lists";

export function TodoPanel({ session }: WorkspaceTabContext) {
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-auto p-2">
      {runTodos(runViewFrom(session.runView)).map(({ actor, todos }) => <TodoList key={actor.id} label={`@${actorAddress(actor)}`} todos={todos} />)}
    </div>
  );
}

export function TodoBadge({ session }: WorkspaceTabContext) {
  const open = runTodos(runViewFrom(session.runView)).reduce((sum, { todos }) => sum + openCount(todos), 0);

  return open > 0 ? <Badge variant="secondary">{open} open</Badge> : null;
}
