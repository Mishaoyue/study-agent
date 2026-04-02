import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Shared task board for coordinator/worker pattern.
 *
 * Tasks have a simple lifecycle FSM:
 *   pending → claimed → in_progress → completed | failed
 *
 * Workers claim tasks atomically. Blocking dependencies prevent
 * claiming until blockers are resolved.
 */

export type TeamTaskStatus = "pending" | "claimed" | "in_progress" | "completed" | "failed";

export type TeamTask = {
  id: string;
  title: string;
  description: string;
  status: TeamTaskStatus;
  owner?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  blockedBy?: string[];
  result?: string;
  priority: number;
};

export class TaskBoard {
  private readonly filePath: string;
  private tasks: TeamTask[] = [];

  constructor(teamDir: string) {
    this.filePath = join(teamDir, "taskboard.json");
  }

  async init(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const content = await readFile(this.filePath, "utf8");
      this.tasks = JSON.parse(content) as TeamTask[];
    } catch {
      this.tasks = [];
    }
  }

  /**
   * Create a new task on the board.
   */
  async createTask(input: {
    title: string;
    description: string;
    createdBy: string;
    blockedBy?: string[];
    priority?: number;
  }): Promise<TeamTask> {
    const task: TeamTask = {
      id: `task_${randomUUID().slice(0, 8)}`,
      title: input.title,
      description: input.description,
      status: "pending",
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      blockedBy: input.blockedBy,
      priority: input.priority ?? 0
    };
    this.tasks.push(task);
    await this.persist();
    return task;
  }

  /**
   * Claim a pending task. Returns success/failure with reason.
   */
  async claimTask(
    taskId: string,
    agentName: string
  ): Promise<{ ok: boolean; reason?: string }> {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) return { ok: false, reason: "Task not found" };
    if (task.status !== "pending") return { ok: false, reason: `Task is ${task.status}` };

    // Check blocking dependencies
    if (task.blockedBy && task.blockedBy.length > 0) {
      const unresolved = task.blockedBy.filter(id => {
        const blocker = this.tasks.find(t => t.id === id);
        return blocker && blocker.status !== "completed";
      });
      if (unresolved.length > 0) {
        return { ok: false, reason: `Blocked by: ${unresolved.join(", ")}` };
      }
    }

    task.status = "claimed";
    task.owner = agentName;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return { ok: true };
  }

  /**
   * Start working on a claimed task.
   */
  async startTask(taskId: string, agentName: string): Promise<boolean> {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task || task.owner !== agentName || task.status !== "claimed") return false;
    task.status = "in_progress";
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return true;
  }

  /**
   * Complete a task with a result.
   */
  async completeTask(taskId: string, agentName: string, result: string): Promise<boolean> {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task || task.owner !== agentName) return false;
    task.status = "completed";
    task.result = result;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return true;
  }

  /**
   * Mark a task as failed.
   */
  async failTask(taskId: string, agentName: string, reason: string): Promise<boolean> {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task || task.owner !== agentName) return false;
    task.status = "failed";
    task.result = reason;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return true;
  }

  /**
   * Get available (claimable) tasks, sorted by priority.
   */
  getAvailableTasks(): TeamTask[] {
    return this.tasks
      .filter(t => t.status === "pending")
      .filter(t => {
        if (!t.blockedBy || t.blockedBy.length === 0) return true;
        return t.blockedBy.every(id => {
          const blocker = this.tasks.find(bt => bt.id === id);
          return blocker?.status === "completed";
        });
      })
      .sort((a, b) => b.priority - a.priority);
  }

  /**
   * Get all tasks.
   */
  getAllTasks(): TeamTask[] {
    return [...this.tasks];
  }

  /**
   * Get tasks owned by a specific agent.
   */
  getTasksByOwner(agentName: string): TeamTask[] {
    return this.tasks.filter(t => t.owner === agentName);
  }

  /**
   * Format a summary of the board.
   */
  formatSummary(): string {
    const byStatus: Record<string, number> = {};
    for (const t of this.tasks) {
      byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    }
    const parts = Object.entries(byStatus).map(([s, c]) => `${s}: ${c}`);
    return `Tasks: ${this.tasks.length} total (${parts.join(", ")})`;
  }

  private async persist(): Promise<void> {
    await writeFile(this.filePath, JSON.stringify(this.tasks, null, 2), "utf8");
  }
}
