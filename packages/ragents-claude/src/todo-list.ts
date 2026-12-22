import type { TodoItem } from "./events.ts";
import { objectFrom, objectsFrom, textFrom, type JsonObject } from "./json.ts";

const statusFrom = (value: unknown): TodoItem["status"] => value === "in_progress" || value === "completed" ? value : "pending";

const updated = (items: readonly TodoItem[], input: JsonObject): readonly TodoItem[] => {
  const id = textFrom(input.taskId) ?? textFrom(input.task_id) ?? textFrom(input.id);
  if (input.status === "deleted") return items.filter((item) => item.id !== id);
  return items.map((item) => item.id !== id ? item : {
    id,
    text: textFrom(input.subject) ?? item.text,
    status: input.status === undefined ? item.status : statusFrom(input.status),
  });
};

/** The list after a finished tool call; undefined when the tool does not touch it. */
export const todosAfter = (items: readonly TodoItem[], name: string, input: JsonObject, output: JsonObject): readonly TodoItem[] | undefined => {
  switch (name) {
    case "TodoWrite":
      return objectsFrom(input.todos).map((todo, index) => ({ id: String(index + 1), text: textFrom(todo.content) ?? "", status: statusFrom(todo.status) }));
    case "TaskCreate": {
      const id = textFrom(objectFrom(output.task).id);
      return id === undefined ? undefined : [...items.filter((item) => item.id !== id), { id, text: textFrom(input.subject) ?? "", status: "pending" }];
    }
    case "TaskUpdate":
      return output.success === false ? undefined : updated(items, input);
    case "TaskList":
      return Array.isArray(output.tasks)
        ? objectsFrom(output.tasks).map((task) => ({ id: textFrom(task.id) ?? "", text: textFrom(task.subject) ?? "", status: statusFrom(task.status) }))
        : undefined;
    default:
      return undefined;
  }
};
