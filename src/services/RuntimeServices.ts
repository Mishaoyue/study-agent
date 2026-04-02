import type { FeatureFlags } from "../flags/FeatureFlags.js";
import type { MemoryManager } from "../memory/MemoryManager.js";
import type { SettingsStore } from "../settings/SettingsStore.js";

export class RuntimeServices {
  private readonly settingsStore: SettingsStore;
  private readonly featureFlags: FeatureFlags;
  private readonly memoryManager: MemoryManager;

  constructor(input: {
    settingsStore: SettingsStore;
    featureFlags: FeatureFlags;
    memoryManager: MemoryManager;
  }) {
    this.settingsStore = input.settingsStore;
    this.featureFlags = input.featureFlags;
    this.memoryManager = input.memoryManager;
  }

  formatSummary(): string {
    return [
      "Runtime Services",
      this.settingsStore.formatSummary(),
      this.featureFlags.formatSummary(),
      this.memoryManager.formatSummary()
    ].join("\n\n");
  }
}
