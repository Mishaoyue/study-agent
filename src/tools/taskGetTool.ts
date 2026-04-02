import type { ToolDefinition } from "../types.js";

export const taskGetTool: ToolDefinition = {
  name: "task_get",
  description: "Get details and output for a background task.",
  inputSchema: {
    required: ["id"]
  },
  async execute(input, context) {
    const id = String(input.id ?? "").trim();
    if (!id) {
      return { ok: false, content: "Missing `id`." };
    }

    const task = context.taskManager.get(id);
    if (!task) {
      return { ok: false, content: `Task not found: ${id}` };
    }

    const output = await context.taskManager.readOutput(id);
    return {
      ok: true,
      content: [
        `Task: ${task.id}`,
        `Status: ${task.status}`,
        `Command: ${task.command}`,
        `Started: ${task.startedAt}`,
        task.endedAt ? `Ended: ${task.endedAt}` : "",
        "",
        "Output:",
        output.trim() || "(no output yet)"
      ]
        .filter(Boolean)
        .join("\n")
    };
  }
};
