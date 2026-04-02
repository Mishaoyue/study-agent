import type { ToolDefinition } from "../types.js";

export const taskStopTool: ToolDefinition = {
  name: "task_stop",
  description: "Stop a running background task by id.",
  inputSchema: {
    required: ["id"]
  },
  async execute(input, context) {
    const id = String(input.id ?? "").trim();
    if (!id) {
      return { ok: false, content: "Missing `id`." };
    }

    const stopped = await context.taskManager.stop(id);
    if (!stopped) {
      return { ok: false, content: `Task not found or already finished: ${id}` };
    }

    return { ok: true, content: `Stopped task ${id}` };
  }
};
