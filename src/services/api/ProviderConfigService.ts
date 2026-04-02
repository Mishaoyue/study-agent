import type { RuntimeSettings, SettingsStore } from "../../settings/SettingsStore.js";

export type ProviderSummary = {
  provider: string;
  modelMode: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
};

export class ProviderConfigService {
  private readonly settingsStore: SettingsStore;

  constructor(settingsStore: SettingsStore) {
    this.settingsStore = settingsStore;
  }

  getSummary(): ProviderSummary {
    const settings = this.settingsStore.getAll();
    const modelMode = settings.modelMode ?? "heuristic";
    return {
      provider: settings.modelProvider ?? modelMode,
      modelMode,
      openaiBaseUrl: settings.openaiBaseUrl,
      openaiModel: settings.openaiModel
    };
  }

  async update(values: Partial<RuntimeSettings>): Promise<void> {
    await this.settingsStore.merge(values);
  }

  formatSummary(): string {
    const summary = this.getSummary();
    return [
      "Provider Configuration",
      `  provider = ${summary.provider}`,
      `  modelMode = ${summary.modelMode}`,
      summary.openaiBaseUrl ? `  openaiBaseUrl = ${summary.openaiBaseUrl}` : "",
      summary.openaiModel ? `  openaiModel = ${summary.openaiModel}` : ""
    ]
      .filter(Boolean)
      .join("\n");
  }
}
