import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

export const writeFileTool: ToolDefinition = {
  name: "write_file",
  description: "Write a UTF-8 text file to disk.",
  inputSchema: {
    required: ["path", "content"]
  },
  async execute(input, context) {
    const pathValue = String(input.path ?? "").trim();
    const content = String(input.content ?? "");

    if (!pathValue) {
      return { ok: false, content: "Missing `path`." };
    }

    try {
      const absolutePath = resolve(context.cwd, pathValue);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, content, "utf8");
      return { ok: true, content: `Wrote ${absolutePath}` };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: message };
    }
  }
};
