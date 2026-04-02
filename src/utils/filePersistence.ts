import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ChatMessage, TaskRecord } from "../types.js";
import type { RuntimeSettings } from "../settings/SettingsStore.js";

export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const content = await readFile(path, "utf8");
    return JSON.parse(content) as T;
  } catch {
    return fallback;
  }
}

export async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2), "utf8");
}

export type RuntimeSnapshot = {
  generatedAt: string;
  cwd: string;
  sessionId: string;
  messageCount: number;
  transcript: ChatMessage[];
  recentMessages: ChatMessage[];
  settings: RuntimeSettings;
  tasks: TaskRecord[];
  team?: {
    name?: string;
    agentName?: string;
    role?: string;
  };
};

export class FilePersistenceService {
  private readonly snapshotsDir: string;

  constructor(rootDir: string) {
    this.snapshotsDir = join(rootDir, "snapshots");
  }

  async persistSnapshot(
    input: Omit<RuntimeSnapshot, "generatedAt"> & { fileName?: string }
  ): Promise<string> {
    const fileName = input.fileName
      ? sanitizeSnapshotName(input.fileName)
      : `snapshot-${timestampSlug()}.json`;
    const path = resolve(this.snapshotsDir, fileName);
    const snapshot: RuntimeSnapshot = {
      generatedAt: new Date().toISOString(),
      cwd: input.cwd,
      sessionId: input.sessionId,
      messageCount: input.messageCount,
      transcript: input.transcript,
      recentMessages: input.recentMessages,
      settings: input.settings,
      tasks: input.tasks,
      team: input.team
    };
    await writeJsonFile(path, snapshot);
    return path;
  }

  async listSnapshots(): Promise<Array<{ name: string; path: string; generatedAt?: string; sessionId?: string }>> {
    await mkdir(this.snapshotsDir, { recursive: true });
    const entries = await readdir(this.snapshotsDir, { withFileTypes: true });
    const snapshots: Array<{ name: string; path: string; generatedAt?: string; sessionId?: string }> = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) {
        continue;
      }
      const path = join(this.snapshotsDir, entry.name);
      const snapshot = await readJsonFile<Partial<RuntimeSnapshot>>(path, {});
      snapshots.push({
        name: entry.name,
        path,
        generatedAt: snapshot.generatedAt,
        sessionId: snapshot.sessionId
      });
    }

    return snapshots.sort((left, right) =>
      (right.generatedAt ?? "").localeCompare(left.generatedAt ?? "")
    );
  }

  async readSnapshot(name: string): Promise<RuntimeSnapshot | null> {
    const path = resolve(this.snapshotsDir, sanitizeSnapshotName(name));
    const snapshot = await readJsonFile<RuntimeSnapshot | null>(path, null);
    return snapshot;
  }

  async formatSnapshots(name?: string): Promise<string> {
    if (name) {
      const snapshot = await this.readSnapshot(name);
      if (!snapshot) {
        return `Snapshot not found: ${sanitizeSnapshotName(name)}`;
      }
      return [
        `Snapshot ${sanitizeSnapshotName(name)}`,
        `generatedAt: ${snapshot.generatedAt}`,
        `cwd: ${snapshot.cwd}`,
        `sessionId: ${snapshot.sessionId}`,
        `messageCount: ${snapshot.messageCount}`,
        `recentMessages: ${snapshot.recentMessages.length}`,
        `tasks: ${snapshot.tasks.length}`,
        snapshot.team
          ? `team: ${snapshot.team.name ?? "unknown"} (${snapshot.team.agentName ?? "unknown"})`
          : "team: none"
      ].join("\n");
    }

    const snapshots = await this.listSnapshots();
    if (snapshots.length === 0) {
      return "Snapshots\n  No snapshots saved yet.";
    }
    return [
      "Snapshots",
      ...snapshots.slice(0, 20).map(snapshot =>
        `  ${snapshot.name} | session=${snapshot.sessionId ?? "unknown"} | generated=${snapshot.generatedAt ?? "unknown"}`
      )
    ].join("\n");
  }
}

function sanitizeSnapshotName(value: string): string {
  const normalized = value.endsWith(".json") ? value : `${value}.json`;
  return normalized.replace(/[^a-zA-Z0-9._-]/g, "-");
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}
