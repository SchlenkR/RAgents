import { actorPluginState, chatPrimaryId, type RunActor, type RunView } from "@ragents/web/run-view";
import { TODO_PLUGIN_ID, todoStateOf, type TodoItem } from "../contract";

export interface ActorTodos {
  actor: RunActor;
  todos: readonly TodoItem[];
}

export const actorTodos = (view: RunView, actorId: string): readonly TodoItem[] =>
  todoStateOf(actorPluginState(view, TODO_PLUGIN_ID, actorId))?.todos ?? [];

/** The non-empty to-do lists of a run: the primary actor's first, then in creation order. */
export const runTodos = (view: RunView | undefined): readonly ActorTodos[] => {
  if (!view) return [];
  const primaryId = chatPrimaryId(view);
  const lists = view.actors.flatMap((actor) => {
    const todos = actorTodos(view, actor.id);
    return todos.length > 0 ? [{ actor, todos }] : [];
  });

  return [...lists.filter(({ actor }) => actor.id === primaryId), ...lists.filter(({ actor }) => actor.id !== primaryId)];
};

export const openCount = (todos: readonly TodoItem[]): number => todos.filter((todo) => todo.status !== "completed").length;
