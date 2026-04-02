import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

export const exportSessionTool: ToolDefinition = {
  name: "export_session",
  description: "Export the current session transcript to a JSON file.",
  inputSchema: {
    required: ["path"]
  },
  async execute(input, context) {
    const pathValue = String(input.path ?? "").trim();
    const transcript = input.transcript;

    if (!pathValue) {
      return { ok: false, content: "Missing `path`." };
    }

    if (!Array.isArray(transcript)) {
      return { ok: false, content: "Missing `transcript` array." };
    }

    try {
      const absolutePath = resolve(context.cwd, pathValue);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, JSON.stringify(transcript, null, 2), "utf8");
      return { ok: true, content: `Exported session to ${absolutePath}` };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: message };
    }
  }
};
