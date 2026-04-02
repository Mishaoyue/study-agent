import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export type TaskRunStatus = "pending" | "running" | "completed" | "failed";

export type TaskRunRecord = {
  id: string;
  title: string;
  prompt: string;
  status: TaskRunStatus;
  createdAt: string;
  updatedAt: string;
  output?: string;
  error?: string;
};

export class TaskFramework {
  private readonly path: string;
  private runs: TaskRunRecord[] = [];

  constructor(baseDir: string) {
    this.path = join(baseDir, "task-runs.json");
  }

  async init(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    try {
      const content = await readFile(this.path, "utf8");
      this.runs = JSON.parse(content) as TaskRunRecord[];
    } catch {
      this.runs = [];
    }
  }

  list(): TaskRunRecord[] {
    return [...this.runs].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  get(id: string): TaskRunRecord | undefined {
    return this.runs.find(run => run.id === id);
  }

  async create(input: { title: string; prompt: string }): Promise<TaskRunRecord> {
    const now = new Date().toISOString();
    const run: TaskRunRecord = {
      id: `run_${randomUUID().slice(0, 8)}`,
      title: input.title,
      prompt: input.prompt,
      status: "pending",
      createdAt: now,
      updatedAt: now
    };
    this.runs.push(run);
    await this.persist();
    return run;
  }

  async markRunning(id: string): Promise<void> {
    const run = this.get(id);
    if (!run) return;
    run.status = "running";
    run.updatedAt = new Date().toISOString();
    await this.persist();
  }

  async markCompleted(id: string, output: string): Promise<void> {
    const run = this.get(id);
    if (!run) return;
    run.status = "completed";
    run.output = output;
    run.updatedAt = new Date().toISOString();
    await this.persist();
  }

  async markFailed(id: string, error: string): Promise<void> {
    const run = this.get(id);
    if (!run) return;
    run.status = "failed";
    run.error = error;
    run.updatedAt = new Date().toISOString();
    await this.persist();
  }

  formatSummary(): string {
    const runs = this.list();
    if (runs.length === 0) {
      return "Task framework: no runs recorded";
    }
    return [
      "Task Framework",
      ...runs.slice(0, 10).map(run => `  ${run.id} [${run.status}] ${run.title}`)
    ].join("\n");
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, JSON.stringify(this.runs, null, 2), "utf8");
  }
}
