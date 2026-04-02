import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function getGitRoot(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function listWorktrees(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["worktree", "list", "--porcelain"], {
      cwd
    });
    return stdout
      .split("\n")
      .filter(line => line.startsWith("worktree "))
      .map(line => line.slice("worktree ".length).trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}
