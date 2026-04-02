import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolDefinition } from "../types.js";

const execFileAsync = promisify(execFile);

export const globFilesTool: ToolDefinition = {
  name: "glob_files",
  description: "Find files by glob-style pattern using ripgrep.",
  inputSchema: {
    required: ["pattern"]
  },
  async execute(input, context) {
    const pattern = String(input.pattern ?? "").trim();
    const limit = Number(input.limit ?? 200);
    if (!pattern) {
      return { ok: false, content: "Missing `pattern`." };
    }

    try {
      const result = await execFileAsync(
        "bash",
        ["-lc", `find . -type f -not -path './.git/*' -not -path './node_modules/*' -not -path './dist/*' -name '${pattern.replace(/'/g, "'\\''")}' | head -${Math.max(1, Math.min(limit, 1000))}`],
        {
          cwd: context.cwd,
          maxBuffer: 1024 * 1024
        }
      );

      return {
        ok: true,
        content: result.stdout.trim() || "No files matched."
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: message };
    }
  }
};
