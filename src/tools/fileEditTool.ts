import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

export const fileEditTool: ToolDefinition = {
  name: "file_edit",
  description:
    "Perform an exact string replacement in a file. Provide old_string (text to find) and new_string (replacement). " +
    "old_string must match exactly one location in the file unless replace_all is true. " +
    "Use this instead of write_file when making targeted edits to existing files.",
  inputSchema: {
    required: ["file_path", "old_string", "new_string"]
  },
  async execute(input, context) {
    const filePath = String(input.file_path ?? "").trim();
    const oldString = String(input.old_string ?? "");
    const newString = String(input.new_string ?? "");
    const replaceAll = Boolean(input.replace_all ?? false);

    if (!filePath) {
      return { ok: false, content: "Missing `file_path`." };
    }

    if (oldString === newString) {
      return { ok: false, content: "`old_string` and `new_string` are identical." };
    }

    const absolutePath = resolve(context.cwd, filePath);

    let content: string;
    try {
      content = await readFile(absolutePath, "utf8");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: `Cannot read file: ${message}` };
    }

    if (!oldString) {
      // Empty old_string means insert at the beginning of the file
      const updated = newString + content;
      await writeFile(absolutePath, updated, "utf8");
      return { ok: true, content: `Inserted text at the beginning of ${absolutePath}` };
    }

    const occurrences = countOccurrences(content, oldString);

    if (occurrences === 0) {
      // Try to provide a helpful hint
      const trimmed = oldString.trim();
      const trimmedCount = trimmed ? countOccurrences(content, trimmed) : 0;
      const hint =
        trimmedCount > 0
          ? ` (found ${trimmedCount} match(es) for the trimmed version — check leading/trailing whitespace)`
          : "";
      return {
        ok: false,
        content: `old_string not found in ${absolutePath}.${hint}`
      };
    }

    if (occurrences > 1 && !replaceAll) {
      return {
        ok: false,
        content:
          `old_string matched ${occurrences} locations in ${absolutePath}. ` +
          "Provide a larger context to match uniquely, or set replace_all=true."
      };
    }

    const updated = replaceAll
      ? content.split(oldString).join(newString)
      : content.replace(oldString, newString);

    await writeFile(absolutePath, updated, "utf8");

    const replacedCount = replaceAll ? occurrences : 1;
    return {
      ok: true,
      content: `Replaced ${replacedCount} occurrence(s) in ${absolutePath}`
    };
  }
};

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let position = 0;
  while (true) {
    const index = haystack.indexOf(needle, position);
    if (index === -1) break;
    count += 1;
    position = index + needle.length;
  }
  return count;
}
