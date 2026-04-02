import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolDefinition } from "../types.js";

const execFileAsync = promisify(execFile);

export const grepTextTool: ToolDefinition = {
  name: "grep_text",
  description: "Search file contents with ripgrep.",
  inputSchema: {
    required: ["pattern"]
  },
  async execute(input, context) {
    const pattern = String(input.pattern ?? "").trim();
    const limit = Number(input.limit ?? 100);
    const pathValue = String(input.path ?? ".").trim();
    if (!pattern) {
      return { ok: false, content: "Missing `pattern`." };
    }

    const sanitizedPattern = pattern.replace(/'/g, "'\\''");
    const sanitizedPath = pathValue.replace(/'/g, "'\\''");

    try {
      const result = await execFileAsync(
        "bash",
        [
          "-lc",
          `grep -rn --color=never '${sanitizedPattern}' '${sanitizedPath}' --include='*' --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=dist | head -${Math.max(1, Math.min(limit, 1000))}`
        ],
        {
          cwd: context.cwd,
          maxBuffer: 1024 * 1024
        }
      );

      return {
        ok: true,
        content: result.stdout.trim() || "No matches found."
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: message };
    }
  }
};
