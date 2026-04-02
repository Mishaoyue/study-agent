import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { HookRegistry } from "../../hooks/HookRegistry.js";
import type { SettingsStore } from "../../settings/SettingsStore.js";

export class HookControlService {
  private readonly hookRegistry: HookRegistry;
  private readonly settingsStore: SettingsStore;
  private readonly rootDir: string;

  constructor(input: {
    hookRegistry: HookRegistry;
    settingsStore: SettingsStore;
    rootDir: string;
  }) {
    this.hookRegistry = input.hookRegistry;
    this.settingsStore = input.settingsStore;
    this.rootDir = input.rootDir;
  }

  isEnabled(): boolean {
    return this.settingsStore.get("hooksEnabled") !== false;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.settingsStore.set("hooksEnabled", enabled);
  }

  async reload(): Promise<number> {
    if (!this.isEnabled()) {
      return 0;
    }

    try {
      const settingsPath = join(this.rootDir, "settings.json");
      const settingsContent = await readFile(settingsPath, "utf8");
      const settings = JSON.parse(settingsContent) as Record<string, unknown>;
      this.hookRegistry.clear();
      return this.hookRegistry.loadFromSettings(settings);
    } catch {
      this.hookRegistry.clear();
      return 0;
    }
  }

  formatSummary(): string {
    return [
      `Hooks enabled: ${this.isEnabled() ? "yes" : "no"}`,
      `Registered hooks: ${this.hookRegistry.list().length}`
    ].join("\n");
  }
}
