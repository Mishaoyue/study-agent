import type { TeamManager } from "../team/TeamManager.js";
import type { TeamTask } from "../team/TaskBoard.js";
import type { LocalAgentTask } from "../tasks/LocalAgentTask.js";

function chunkGoal(goal: string): string[] {
  const parts = goal
    .replace(/\band then\b/gi, ";")
    .replace(/\bthen\b/gi, ";")
    .split(/[;\n]/)
    .map(part => part.trim())
    .filter(Boolean);

  if (parts.length > 1) {
    return parts;
  }

  return [
    `Investigate the relevant files for: ${goal}`,
    "Implement the narrowest safe change",
    "Verify the outcome and capture follow-up work"
  ];
}

export class Coordinator {
  private readonly teamManager: TeamManager;

  constructor(teamManager: TeamManager) {
    this.teamManager = teamManager;
  }

  async planGoal(goal: string, coordinatorName: string): Promise<TeamTask[]> {
    const chunks = chunkGoal(goal);
    const tasks: TeamTask[] = [];
    let previousTaskId: string | undefined;

    for (const [index, chunk] of chunks.entries()) {
      const task = await this.teamManager.dispatchTask({
        title: `Step ${index + 1}`,
        description: chunk,
        coordinator: coordinatorName,
        blockedBy: previousTaskId ? [previousTaskId] : undefined,
        priority: Math.max(1, chunks.length - index)
      });
      tasks.push(task);
      previousTaskId = task.id;
    }

    return tasks;
  }

  async autoAssignIdleWorkers(): Promise<Array<{ worker: string; taskId: string }>> {
    const assignments: Array<{ worker: string; taskId: string }> = [];
    const idleWorkers = this.teamManager
      .listMembers()
      .filter(member => member.role === "worker" && member.status !== "busy");

    for (const worker of idleWorkers) {
      const task = await this.teamManager.claimNextTask(worker.name);
      if (task) {
        assignments.push({ worker: worker.name, taskId: task.id });
      }
    }

    return assignments;
  }

  async executeAssignedTasks(input: {
    workerName: string;
    runner: LocalAgentTask;
  }): Promise<Array<{ taskId: string; status: "completed" | "failed" }>> {
    const owned = this.teamManager.taskBoard
      .getTasksByOwner(input.workerName)
      .filter(task => task.status === "in_progress" || task.status === "claimed");

    const results: Array<{ taskId: string; status: "completed" | "failed" }> = [];

    for (const task of owned) {
      try {
        const output = await input.runner.run(task.description);
        await this.teamManager.reportCompletion(input.workerName, task.id, output);
        results.push({ taskId: task.id, status: "completed" });
      } catch (error) {
        await this.teamManager.reportFailure(
          input.workerName,
          task.id,
          error instanceof Error ? error.message : String(error)
        );
        results.push({ taskId: task.id, status: "failed" });
      }
    }

    return results;
  }

  formatQueue(): string {
    const tasks = this.teamManager.taskBoard.getAllTasks();
    if (tasks.length === 0) {
      return "Coordinator queue: no tasks";
    }
    return [
      "Coordinator Queue",
      ...tasks.map(task => {
        const owner = task.owner ? ` -> ${task.owner}` : "";
        return `  ${task.id} [${task.status}]${owner} ${task.title}`;
      })
    ].join("\n");
  }
}
