import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ToolDefinition } from "../types.js";

/**
 * Jupyter notebook (.ipynb) editing tool.
 *
 * Supported operations:
 *   - read: Display cells with their types and content
 *   - insert: Insert a new cell at a given index
 *   - replace: Replace a cell's source at a given index
 *   - delete: Delete a cell at a given index
 */

type NotebookCell = {
  cell_type: "code" | "markdown" | "raw";
  source: string[];
  metadata: Record<string, unknown>;
  outputs?: unknown[];
  execution_count?: number | null;
};

type Notebook = {
  nbformat: number;
  nbformat_minor: number;
  metadata: Record<string, unknown>;
  cells: NotebookCell[];
};

export const notebookEditTool: ToolDefinition = {
  name: "notebook_edit",
  description:
    "Read or edit Jupyter notebook (.ipynb) files. " +
    "Operations: read (show cells), insert (add cell), replace (edit cell source), delete (remove cell). " +
    "Parameters: path (required), operation (required), index (for insert/replace/delete), " +
    "cell_type ('code'|'markdown', for insert), source (string, for insert/replace).",
  inputSchema: {
    required: ["path", "operation"]
  },
  async execute(input, context) {
    const pathValue = String(input.path ?? "").trim();
    const operation = String(input.operation ?? "").trim();

    if (!pathValue) return { ok: false, content: "Missing `path`." };
    if (!operation) return { ok: false, content: "Missing `operation`." };

    const absolutePath = resolve(context.cwd, pathValue);

    switch (operation) {
      case "read":
        return readNotebook(absolutePath);
      case "insert":
        return insertCell(absolutePath, input);
      case "replace":
        return replaceCell(absolutePath, input);
      case "delete":
        return deleteCell(absolutePath, input);
      default:
        return {
          ok: false,
          content: `Unknown operation: "${operation}". Use read, insert, replace, or delete.`
        };
    }
  }
};

async function loadNotebook(path: string): Promise<Notebook> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as Notebook;
}

async function saveNotebook(path: string, nb: Notebook): Promise<void> {
  await writeFile(path, JSON.stringify(nb, null, 1) + "\n", "utf8");
}

function cellSourceText(cell: NotebookCell): string {
  return Array.isArray(cell.source) ? cell.source.join("") : String(cell.source);
}

async function readNotebook(
  path: string
): Promise<{ ok: boolean; content: string }> {
  try {
    const nb = await loadNotebook(path);
    const lines: string[] = [
      `Notebook: ${path}`,
      `Format: ${nb.nbformat}.${nb.nbformat_minor}`,
      `Cells: ${nb.cells.length}`,
      ""
    ];

    for (let i = 0; i < nb.cells.length; i++) {
      const cell = nb.cells[i];
      const source = cellSourceText(cell);
      const preview =
        source.length > 500 ? source.slice(0, 500) + "..." : source;
      lines.push(`--- Cell ${i} [${cell.cell_type}] ---`);
      lines.push(preview);
      lines.push("");
    }

    return { ok: true, content: lines.join("\n") };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Cannot read notebook: ${message}` };
  }
}

async function insertCell(
  path: string,
  input: Record<string, unknown>
): Promise<{ ok: boolean; content: string }> {
  const index = Number(input.index ?? -1);
  const cellType = String(input.cell_type ?? "code") as "code" | "markdown";
  const source = String(input.source ?? "");

  try {
    const nb = await loadNotebook(path);
    const insertAt = index < 0 ? nb.cells.length : Math.min(index, nb.cells.length);

    const newCell: NotebookCell = {
      cell_type: cellType,
      source: source.split("\n").map((line, i, arr) =>
        i < arr.length - 1 ? line + "\n" : line
      ),
      metadata: {},
      ...(cellType === "code" ? { outputs: [], execution_count: null } : {})
    };

    nb.cells.splice(insertAt, 0, newCell);
    await saveNotebook(path, nb);

    return {
      ok: true,
      content: `Inserted ${cellType} cell at index ${insertAt}. Total cells: ${nb.cells.length}`
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Insert failed: ${message}` };
  }
}

async function replaceCell(
  path: string,
  input: Record<string, unknown>
): Promise<{ ok: boolean; content: string }> {
  const index = Number(input.index ?? -1);
  const source = String(input.source ?? "");

  if (index < 0) {
    return { ok: false, content: "Missing or invalid `index`." };
  }

  try {
    const nb = await loadNotebook(path);
    if (index >= nb.cells.length) {
      return {
        ok: false,
        content: `Index ${index} out of range (notebook has ${nb.cells.length} cells).`
      };
    }

    nb.cells[index].source = source.split("\n").map((line, i, arr) =>
      i < arr.length - 1 ? line + "\n" : line
    );

    // Clear outputs for code cells when replacing
    if (nb.cells[index].cell_type === "code") {
      nb.cells[index].outputs = [];
      nb.cells[index].execution_count = null;
    }

    await saveNotebook(path, nb);
    return {
      ok: true,
      content: `Replaced cell ${index} [${nb.cells[index].cell_type}].`
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Replace failed: ${message}` };
  }
}

async function deleteCell(
  path: string,
  input: Record<string, unknown>
): Promise<{ ok: boolean; content: string }> {
  const index = Number(input.index ?? -1);

  if (index < 0) {
    return { ok: false, content: "Missing or invalid `index`." };
  }

  try {
    const nb = await loadNotebook(path);
    if (index >= nb.cells.length) {
      return {
        ok: false,
        content: `Index ${index} out of range (notebook has ${nb.cells.length} cells).`
      };
    }

    const removed = nb.cells.splice(index, 1)[0];
    await saveNotebook(path, nb);
    return {
      ok: true,
      content: `Deleted cell ${index} [${removed.cell_type}]. Remaining: ${nb.cells.length}`
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Delete failed: ${message}` };
  }
}
