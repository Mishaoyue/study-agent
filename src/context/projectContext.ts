import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

/**
 * Search paths for CLAUDE.md files, in priority order.
 * All found files are concatenated into the system prompt.
 */
function getCandidatePaths(cwd: string): string[] {
  const candidates = new Set<string>();
  candidates.add(join(homedir(), "CLAUDE.md"));

  let current = resolve(cwd);
  while (true) {
    candidates.add(join(current, "CLAUDE.md"));
    candidates.add(join(current, ".claude", "CLAUDE.md"));
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return Array.from(candidates);
}

async function tryReadFile(path: string): Promise<string | null> {
  try {
    const content = await readFile(path, "utf8");
    return content.trim() || null;
  } catch {
    return null;
  }
}

export type ProjectContextResult = {
  /** Combined system prompt snippet from all CLAUDE.md files. */
  prompt: string;
  /** List of files that were successfully loaded. */
  loadedFiles: string[];
};

async function loadExtraContextFiles(cwd: string): Promise<Array<{ path: string; content: string }>> {
  const roots = [join(cwd, ".clean-agent", "context"), join(cwd, ".claude", "context")];
  const files: Array<{ path: string; content: string }> = [];

  for (const root of roots) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) {
        continue;
      }
      const path = join(root, entry.name);
      const content = await tryReadFile(path);
      if (content) {
        files.push({ path, content });
      }
    }
  }

  return files.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * Loads all CLAUDE.md files found in the standard search paths and
 * combines them into a single system prompt section.
 */
export async function loadProjectContext(
  cwd: string
): Promise<ProjectContextResult> {
  const candidates = getCandidatePaths(cwd);
  const loadedFiles: string[] = [];
  const sections: string[] = [];

  for (const filePath of candidates) {
    const content = await tryReadFile(filePath);
    if (content) {
      loadedFiles.push(filePath);
      sections.push(`# From ${filePath}\n${content}`);
    }
  }

  const extraFiles = await loadExtraContextFiles(cwd);
  for (const file of extraFiles) {
    loadedFiles.push(file.path);
    sections.push(`# Context ${file.path}\n${file.content}`);
  }

  if (sections.length === 0) {
    return { prompt: "", loadedFiles: [] };
  }

  const prompt = [
    "The following project instructions were loaded from CLAUDE.md files.",
    "Follow these instructions when working in this project:\n",
    ...sections
  ].join("\n\n");

  return { prompt, loadedFiles };
}
