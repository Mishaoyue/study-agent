import type { ToolDefinition } from "../types.js";
import { BashSafetyChecker } from "../safety/BashSafetyChecker.js";

const safetyChecker = new BashSafetyChecker();

export const backgroundBashTool: ToolDefinition = {
  name: "background_bash",
  description: "Start a shell command in the background and return a task id.",
  inputSchema: {
    required: ["command"]
  },
  async execute(input, context) {
    const command = String(input.command ?? "").trim();
    if (!command) {
      return { ok: false, content: "Missing `command`." };
    }

    // Safety check
    const verdict = safetyChecker.check(command);
    if (verdict.level === "block") {
      return {
        ok: false,
        content: `Command blocked [${verdict.layer}]: ${verdict.reason}`
      };
    }

    const task = await context.taskManager.start(command, { cwd: context.cwd });
    const warning =
      verdict.level === "warn"
        ? `⚠ Safety warning [${verdict.layer}]: ${verdict.reason}\n`
        : "";
    return {
      ok: true,
      content: `${warning}Started background task ${task.id}\nCommand: ${task.command}\nOutput: ${task.outputPath}`
    };
  }
};
