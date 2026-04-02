import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type RuntimeSettings = {
  modelMode?: string;
  modelProvider?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  defaultAgentProfile?: string;
  outputStyle?: string;
  permissionPolicy?: import("../agent/PermissionGate.js").PermissionPolicy;
  hooksEnabled?: boolean;
  teamName?: string;
  teamRole?: "coordinator" | "worker";
  teamAgentName?: string;
};

export class SettingsStore {
  private readonly path: string;
  private settings: RuntimeSettings = {};

  constructor(configDir: string) {
    this.path = join(configDir, "settings.json");
  }

  async init(): Promise<void> {
    try {
      const content = await readFile(this.path, "utf8");
      this.settings = JSON.parse(content) as RuntimeSettings;
    } catch {
      this.settings = {};
    }
  }

  getAll(): RuntimeSettings {
    return { ...this.settings };
  }

  get<K extends keyof RuntimeSettings>(key: K): RuntimeSettings[K] {
    return this.settings[key];
  }

  async set<K extends keyof RuntimeSettings>(
    key: K,
    value: RuntimeSettings[K] | undefined
  ): Promise<void> {
    if (value === undefined || value === "") {
      delete this.settings[key];
    } else {
      this.settings[key] = value;
    }
    await this.persist();
  }

  async merge(values: Partial<RuntimeSettings>): Promise<void> {
    const next = { ...this.settings } as Record<string, unknown>;
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined || value === "") {
        delete next[key];
      } else {
        next[key] = value;
      }
    }
    this.settings = next as RuntimeSettings;
    await this.persist();
  }

  formatSummary(): string {
    const entries = Object.entries(this.settings);
    if (entries.length === 0) {
      return "Settings: no local overrides";
    }
    return [
      "Settings:",
      ...entries.map(([key, value]) => `  ${key} = ${String(value)}`)
    ].join("\n");
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, JSON.stringify(this.settings, null, 2), "utf8");
  }
}
