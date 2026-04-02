import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

export const readFileTool: ToolDefinition = {
  name: "read_file",
  description: "Read a UTF-8 text file from disk.",
  inputSchema: {
    required: ["path"]
  },
  async execute(input, context) {
    const pathValue = String(input.path ?? "").trim();
    if (!pathValue) {
      return { ok: false, content: "Missing `path`." };
    }

    try {
      const content = await readFile(resolve(context.cwd, pathValue), "utf8");
      return { ok: true, content };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: message };
    }
  }
};
