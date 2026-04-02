import type { ToolDefinition } from "../types.js";

export const tasksListTool: ToolDefinition = {
  name: "tasks_list",
  description: "List known background tasks.",
  async execute(_input, context) {
    const tasks = context.taskManager.list();
    if (tasks.length === 0) {
      return { ok: true, content: "No tasks found." };
    }

    return {
      ok: true,
      content: tasks
        .map(
          task =>
            `${task.id} | ${task.status} | ${task.command} | started ${task.startedAt}`
        )
        .join("\n")
    };
  }
};
