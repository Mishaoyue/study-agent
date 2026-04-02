import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

function deriveTasks(goal: string): string[] {
  const normalized = goal
    .replace(/[。！？]/g, ".")
    .replace(/\bthen\b/gi, ";")
    .replace(/\band then\b/gi, ";")
    .replace(/\s+-\s+/g, ";");

  const raw = normalized
    .split(/[;\n.]/)
    .map(part => part.trim())
    .filter(Boolean);

  const tasks = raw.length > 1 ? raw : [
    `Clarify the target outcome for: ${goal}`,
    "Inspect the relevant files, APIs, and constraints",
    "Implement the smallest safe change set",
    "Verify behavior and summarize follow-up risks"
  ];

  return tasks.slice(0, 8);
}

export const taskDecomposeTool: ToolDefinition = {
  name: "task_decompose",
  description:
    "Break a larger goal into a structured checklist and optionally save it to disk.",
  inputSchema: {
    required: ["goal"]
  },
  async execute(input, context) {
    const goal = String(input.goal ?? "").trim();
    const pathValue = String(input.path ?? ".clean-agent/tasks/latest-plan.md").trim();
    const writeToDisk = input.write_to_disk === undefined ? true : Boolean(input.write_to_disk);
    const providedTasks = Array.isArray(input.tasks)
      ? input.tasks.map(item => String(item).trim()).filter(Boolean)
      : [];

    if (!goal) {
      return { ok: false, content: "Missing `goal`." };
    }

    const tasks = providedTasks.length > 0 ? providedTasks : deriveTasks(goal);
    const markdown = [
      `# Task Plan`,
      "",
      `Goal: ${goal}`,
      "",
      ...tasks.map(item => `- [ ] ${item}`)
    ].join("\n") + "\n";

    if (writeToDisk) {
      const absolutePath = resolve(context.cwd, pathValue);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, markdown, "utf8");
      return {
        ok: true,
        content: `Created task plan with ${tasks.length} items at ${absolutePath}`
      };
    }

    return {
      ok: true,
      content: markdown
    };
  }
};
