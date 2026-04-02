import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import type { TaskRecord, TaskStartOptions } from "../types.js";

type RunningTask = {
  record: TaskRecord;
  process: ChildProcess;
};

export class TaskManager {
  private readonly baseDir: string;
  private readonly tasks = new Map<string, RunningTask | { record: TaskRecord }>();
  private readonly indexPath: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    this.indexPath = join(baseDir, "index.json");
  }

  async init(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });

    let storedTasks: TaskRecord[] = [];
    try {
      const content = await readFile(this.indexPath, "utf8");
      storedTasks = JSON.parse(content) as TaskRecord[];
    } catch {
      storedTasks = [];
    }

    for (const task of storedTasks) {
      const normalized =
        task.status === "running"
          ? {
              ...task,
              status: "failed" as const,
              endedAt: task.endedAt ?? new Date().toISOString()
            }
          : task;
      this.tasks.set(normalized.id, { record: normalized });
    }

    await this.persistIndex();
  }

  async start(command: string, options?: TaskStartOptions): Promise<TaskRecord> {
    await mkdir(this.baseDir, { recursive: true });

    const id = randomUUID();
    const outputPath = join(this.baseDir, `${id}.log`);
    await writeFile(outputPath, "", "utf8");

    const child = spawn("bash", ["-lc", command], {
      cwd: options?.cwd ?? process.cwd(),
      env: {
        ...process.env,
        ...options?.env
      },
      detached: false,
      stdio: ["ignore", "pipe", "pipe"]
    });

    const record: TaskRecord = {
      id,
      command,
      status: "running",
      outputPath,
      startedAt: new Date().toISOString()
    };

    const output = createWriteStream(outputPath, { flags: "a" });
    child.stdout?.pipe(output);
    child.stderr?.pipe(output);

    this.tasks.set(id, { record, process: child });
    await this.persistIndex();

    child.on("exit", code => {
      void (async () => {
      const existing = this.tasks.get(id);
      const currentRecord = existing?.record ?? record;
      const nextRecord: TaskRecord = {
        ...currentRecord,
        status:
          currentRecord.status === "stopped"
            ? "stopped"
            : code === 0
              ? "completed"
              : "failed",
        exitCode: code === null ? undefined : code,
        endedAt: new Date().toISOString()
      };
      this.tasks.set(id, { record: nextRecord });
      await this.persistIndex();
      output.end();
      })();
    });

    child.on("error", async error => {
      const nextRecord: TaskRecord = {
        ...record,
        status: "failed",
        endedAt: new Date().toISOString()
      };
      this.tasks.set(id, { record: nextRecord });
      await this.persistIndex();
      await writeFile(
        outputPath,
        `Task failed to start: ${error.message}\n`,
        "utf8"
      );
      output.end();
    });

    return record;
  }

  list(): TaskRecord[] {
    return Array.from(this.tasks.values())
      .map(item => item.record)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id)?.record;
  }

  async stop(id: string): Promise<boolean> {
    const task = this.tasks.get(id);
    if (!task || !("process" in task)) {
      return false;
    }

    task.process.kill("SIGTERM");
    const updated: TaskRecord = {
      ...task.record,
      status: "stopped",
      endedAt: new Date().toISOString()
    };
    this.tasks.set(id, { record: updated });
    await this.persistIndex();
    return true;
  }

  async readOutput(id: string): Promise<string> {
    const task = this.tasks.get(id);
    if (!task) {
      throw new Error(`Task not found: ${id}`);
    }

    return readFile(task.record.outputPath, "utf8");
  }

  private async persistIndex(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    const records = this.list();
    await writeFile(this.indexPath, JSON.stringify(records, null, 2), "utf8");
  }
}
