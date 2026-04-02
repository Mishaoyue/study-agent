import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolDefinition } from "../types.js";
import { BashSafetyChecker } from "../safety/BashSafetyChecker.js";

const execFileAsync = promisify(execFile);
const safetyChecker = new BashSafetyChecker();

export const bashTool: ToolDefinition = {
  name: "bash",
  description: "Run a shell command in bash.",
  inputSchema: {
    required: ["command"]
  },
  async execute(input, context) {
    const command = String(input.command ?? "").trim();
    if (!command) {
      return { ok: false, content: "Missing `command`." };
    }

    // Multi-layer safety check
    const verdict = safetyChecker.check(command);
    if (verdict.level === "block") {
      return {
        ok: false,
        content: `Command blocked [${verdict.layer}]: ${verdict.reason}`
      };
    }

    // Warnings are included in output but execution proceeds
    const warning =
      verdict.level === "warn"
        ? `⚠ Safety warning [${verdict.layer}]: ${verdict.reason}\n`
        : "";

    try {
      const result = await execFileAsync("bash", ["-lc", command], {
        cwd: context.cwd,
        maxBuffer: 1024 * 1024
      });
      const stdout = result.stdout?.trim() ?? "";
      const stderr = result.stderr?.trim() ?? "";
      return {
        ok: true,
        content: warning + [stdout, stderr].filter(Boolean).join("\n")
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: warning + message };
    }
  }
};
