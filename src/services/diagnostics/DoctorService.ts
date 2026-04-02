import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import type { FeatureFlags } from "../../flags/FeatureFlags.js";
import type { SettingsStore } from "../../settings/SettingsStore.js";
import type { TaskManager } from "../../agent/TaskManager.js";
import type { SessionStore } from "../../agent/SessionStore.js";

type CheckResult = {
  name: string;
  status: "ok" | "warn";
  detail: string;
};

export class DoctorService {
  private readonly rootDir: string;
  private readonly settingsStore: SettingsStore;
  private readonly featureFlags: FeatureFlags;
  private readonly taskManager: TaskManager;
  private readonly sessionStore: SessionStore;

  constructor(input: {
    rootDir: string;
    settingsStore: SettingsStore;
    featureFlags: FeatureFlags;
    taskManager: TaskManager;
    sessionStore: SessionStore;
  }) {
    this.rootDir = input.rootDir;
    this.settingsStore = input.settingsStore;
    this.featureFlags = input.featureFlags;
    this.taskManager = input.taskManager;
    this.sessionStore = input.sessionStore;
  }

  async run(): Promise<CheckResult[]> {
    const checks: CheckResult[] = [];

    checks.push({
      name: "node",
      status: process.version ? "ok" : "warn",
      detail: `Runtime ${process.version}`
    });

    checks.push({
      name: "model",
      status: "ok",
      detail: `Configured model mode: ${this.settingsStore.get("modelMode") ?? "heuristic"}`
    });

    checks.push({
      name: "permissions",
      status: "ok",
      detail: `Permission policy: ${this.settingsStore.get("permissionPolicy") ?? "ask"}`
    });

    checks.push({
      name: "hooks",
      status: "ok",
      detail: `Hooks enabled: ${this.settingsStore.get("hooksEnabled") !== false ? "yes" : "no"}`
    });

    const sessionDir = join(this.rootDir, "sessions");
    checks.push(await this.checkPath("sessions", sessionDir));

    const taskDir = join(this.rootDir, "tasks");
    checks.push(await this.checkPath("tasks", taskDir));

    const sessions = await this.sessionStore.listSessions();
    checks.push({
      name: "session-count",
      status: sessions.length > 0 ? "ok" : "warn",
      detail: `Saved sessions: ${sessions.length}`
    });

    const tasks = this.taskManager.list();
    checks.push({
      name: "task-count",
      status: "ok",
      detail: `Known background tasks: ${tasks.length}`
    });

    checks.push({
      name: "flags",
      status: "ok",
      detail: `Feature flags loaded: ${this.featureFlags.list().length}`
    });

    return checks;
  }

  async formatReport(): Promise<string> {
    const checks = await this.run();
    return [
      "Doctor Report",
      ...checks.map(check => `  [${check.status}] ${check.name}: ${check.detail}`)
    ].join("\n");
  }

  private async checkPath(name: string, path: string): Promise<CheckResult> {
    try {
      await access(path, constants.R_OK | constants.W_OK);
      return { name, status: "ok", detail: `${path} is readable and writable` };
    } catch {
      return { name, status: "warn", detail: `${path} is missing or not writable yet` };
    }
  }
}
