import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ToolDefinition, ToolExecutionContext } from "../types.js";

const execFileAsync = promisify(execFile);

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

export const agentTool: ToolDefinition = {
  name: "agent",
  description:
    "Spawn a sub-agent to handle a task. Supports optional git worktree isolation " +
    "and background execution. Parameters: prompt (required), description (required), " +
    "isolation ('worktree' for git worktree), run_in_background (boolean).",
  inputSchema: {
    required: ["prompt", "description"]
  },
  async execute(input, context) {
    const prompt = String(input.prompt ?? "").trim();
    const description = String(input.description ?? "").trim();
    const isolation = String(input.isolation ?? "").trim();
    const runInBackground = Boolean(input.run_in_background ?? false);
    const profile = String(input.profile ?? "").trim();

    if (!prompt) {
      return { ok: false, content: "Missing `prompt`." };
    }
    if (!description) {
      return { ok: false, content: "Missing `description`." };
    }

    let agentCwd = context.cwd;
    let worktreePath: string | null = null;
    let worktreeBranch: string | null = null;

    if (isolation === "worktree") {
      try {
        const worktree = await createWorktree(context.cwd);
        agentCwd = worktree.path;
        worktreePath = worktree.path;
        worktreeBranch = worktree.branch;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, content: `Failed to create worktree: ${message}` };
      }
    }

    if (runInBackground) {
      return runBackgroundAgent(prompt, description, agentCwd, context, {
        worktreePath,
        worktreeBranch,
        profile
      });
    }

    return runInlineAgent(prompt, description, agentCwd, context, {
      worktreePath,
      worktreeBranch,
      profile
    });
  }
};

async function runInlineAgent(
  prompt: string,
  description: string,
  cwd: string,
  context: ToolExecutionContext,
  worktree: { worktreePath: string | null; worktreeBranch: string | null; profile: string }
): Promise<{ ok: boolean; content: string }> {
  if (!context.delegate) {
    return { ok: false, content: "Delegation not available." };
  }

  let enrichedPrompt = prompt;
  if (worktree.worktreePath) {
    enrichedPrompt =
      `[You are running in an isolated git worktree at ${worktree.worktreePath} on branch ${worktree.worktreeBranch}. ` +
      `Use that directory as your working tree and re-read any files you need from there.]\n\n` +
      prompt;
  }

  try {
    const result = await context.delegate(enrichedPrompt, {
      cwd,
      profile: worktree.profile || undefined
    });

    if (worktree.worktreePath) {
      await cleanupWorktree(worktree.worktreePath, worktree.worktreeBranch);
    }

    return {
      ok: true,
      content: `[${description}]\n${result}`
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Agent error: ${message}` };
  }
}

async function runBackgroundAgent(
  prompt: string,
  description: string,
  cwd: string,
  context: ToolExecutionContext,
  worktree: { worktreePath: string | null; worktreeBranch: string | null; profile: string }
): Promise<{ ok: boolean; content: string }> {
  const agentTaskId = randomUUID().slice(0, 8);
  const taskDir = join(cwd, ".clean-agent", "agent-tasks");
  await mkdir(taskDir, { recursive: true });

  const promptFile = join(taskDir, `${agentTaskId}-prompt.txt`);
  await writeFile(promptFile, prompt, "utf8");

  const command = [
    shellQuote(process.execPath),
    shellQuote(process.argv[1] ?? join(process.cwd(), "dist", "index.js")),
    "--session",
    shellQuote(`subagent-${agentTaskId}`),
    "--cwd",
    shellQuote(cwd),
    ...(worktree.profile
      ? ["--agent-profile", shellQuote(worktree.profile)]
      : []),
    "--prompt-file",
    shellQuote(promptFile)
  ].join(" ");

  try {
    const task = await context.taskManager.start(command, { cwd });
    const info = [
      `Background agent started: ${description}`,
      `Task ID: ${task.id}`,
      `Agent CWD: ${cwd}`,
      worktree.profile ? `Profile: ${worktree.profile}` : null,
      worktree.worktreePath
        ? `Worktree: ${worktree.worktreePath} (branch: ${worktree.worktreeBranch})`
        : null,
      `Use /task ${task.id} to check progress.`
    ]
      .filter(Boolean)
      .join("\n");
    return { ok: true, content: info };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, content: `Failed to start background agent: ${message}` };
  }
}

async function createWorktree(cwd: string): Promise<{ path: string; branch: string }> {
  const { stdout: gitRoot } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
    cwd
  });
  const root = gitRoot.trim();

  let baseBranch: string;
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: root
    });
    baseBranch = stdout.trim();
  } catch {
    baseBranch = "main";
  }

  const id = randomUUID().slice(0, 8);
  const branch = `agent-worktree-${id}`;
  const worktreePath = join(root, ".worktrees", `agent-${id}`);
  await mkdir(join(root, ".worktrees"), { recursive: true });

  await execFileAsync("git", ["worktree", "add", "-B", branch, worktreePath, baseBranch], {
    cwd: root
  });

  return { path: worktreePath, branch };
}

async function cleanupWorktree(
  worktreePath: string,
  branch: string | null
): Promise<void> {
  try {
    const { stdout: status } = await execFileAsync("git", ["status", "--porcelain"], {
      cwd: worktreePath
    });

    const { stdout: log } = await execFileAsync(
      "git",
      ["log", "--oneline", `${branch ?? "HEAD"}..HEAD`],
      { cwd: worktreePath }
    ).catch(() => ({ stdout: "" }));

    const hasChanges = status.trim().length > 0 || log.trim().length > 0;
    if (hasChanges) {
      return;
    }

    const { stdout: gitRoot } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd: resolve(worktreePath, "..")
    }).catch(() => ({ stdout: "" }));

    const root = gitRoot.trim();
    if (!root) {
      return;
    }

    await execFileAsync("git", ["worktree", "remove", worktreePath, "--force"], {
      cwd: root
    }).catch(() => {});

    if (branch) {
      await execFileAsync("git", ["branch", "-D", branch], { cwd: root }).catch(() => {});
    }
  } catch {
    // best-effort cleanup
  }
}
