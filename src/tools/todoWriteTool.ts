import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

export const todoWriteTool: ToolDefinition = {
  name: "todo_write",
  description: "Write a lightweight plan or checklist file for the current task.",
  inputSchema: {
    required: ["items"]
  },
  async execute(input, context) {
    const pathValue = String(input.path ?? ".clean-agent/TODO.md").trim();
    const items = Array.isArray(input.items)
      ? input.items.map(item => String(item))
      : [];

    if (items.length === 0) {
      return { ok: false, content: "Missing `items` array." };
    }

    const absolutePath = resolve(context.cwd, pathValue);
    await mkdir(dirname(absolutePath), { recursive: true });
    const content = items.map(item => `- [ ] ${item}`).join("\n") + "\n";
    await writeFile(absolutePath, content, "utf8");
    return { ok: true, content: `Wrote plan to ${absolutePath}` };
  }
};
