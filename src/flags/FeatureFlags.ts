import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Dual-layer feature flag system.
 *
 * Layer 1 — Build-time flags:
 *   Static flags defined at build time. In clean-agent these are simply
 *   constant values (unlike Claude Code's Bun `feature()` intrinsics that
 *   enable dead-code elimination). Can be overridden by env vars.
 *
 * Layer 2 — Runtime flags:
 *   Loaded from a local config file and optionally refreshed from a
 *   remote endpoint. Supports TTL-based caching.
 */

export type FlagValue = boolean | string | number;

type FlagDefinition = {
  value: FlagValue;
  source: "build" | "env" | "local" | "remote";
  updatedAt?: string;
};

// Default build-time flags
const BUILD_FLAGS: Record<string, FlagValue> = {
  // Core features
  STREAMING: true,
  PARALLEL_TOOLS: true,
  CONTEXT_COMPRESSION: true,
  AUTO_MEMORY: true,
  BASH_SAFETY: true,

  // Experimental / gated
  TEAM_MODE: false,
  COORDINATOR_MODE: false,
  MCP_SUPPORT: true,
  SKILLS_SUPPORT: true,
  HOOKS_SUPPORT: true,

  // Future features (disabled by default)
  DAEMON: false,
  KAIROS: false,
  VOICE_MODE: false,
  AGENT_TRIGGERS: false,
  PROACTIVE_NOTIFICATIONS: false,
};

export class FeatureFlags {
  private flags = new Map<string, FlagDefinition>();
  private readonly localPath: string;
  private readonly remoteUrl?: string;
  private readonly refreshIntervalMs: number;
  private lastRemoteFetch = 0;

  constructor(options: {
    configDir: string;
    remoteUrl?: string;
    refreshIntervalMs?: number;
  }) {
    this.localPath = join(options.configDir, "feature-flags.json");
    this.remoteUrl = options.remoteUrl ?? process.env.FEATURE_FLAGS_URL;
    this.refreshIntervalMs = options.refreshIntervalMs ?? 60 * 60 * 1000; // 1 hour

    // Layer 1: Load build-time defaults
    for (const [key, value] of Object.entries(BUILD_FLAGS)) {
      this.flags.set(key, { value, source: "build" });
    }

    // Layer 1b: Override from environment variables (FEATURE_xxx)
    for (const [envKey, envValue] of Object.entries(process.env)) {
      if (!envKey.startsWith("FEATURE_") || !envValue) continue;
      const flagName = envKey.slice(8); // strip FEATURE_ prefix
      const parsed = this.parseValue(envValue);
      this.flags.set(flagName, { value: parsed, source: "env" });
    }
  }

  /**
   * Initialize: load local overrides and optionally fetch remote.
   */
  async init(): Promise<void> {
    // Layer 2a: Load local config
    await this.loadLocal();

    // Layer 2b: Fetch remote if configured and stale
    if (this.remoteUrl) {
      await this.fetchRemote().catch(() => {}); // best-effort
    }
  }

  /**
   * Check if a feature is enabled.
   */
  isEnabled(name: string): boolean {
    const flag = this.flags.get(name);
    if (!flag) return false;
    return flag.value === true || flag.value === "true" || flag.value === 1;
  }

  /**
   * Get a flag's value.
   */
  get(name: string): FlagValue | undefined {
    return this.flags.get(name)?.value;
  }

  /**
   * Override a flag at runtime.
   */
  async set(name: string, value: FlagValue): Promise<void> {
    this.flags.set(name, {
      value,
      source: "local",
      updatedAt: new Date().toISOString()
    });
    await this.persistLocal();
  }

  /**
   * List all flags with their values and sources.
   */
  list(): Array<{ name: string; value: FlagValue; source: string }> {
    const result: Array<{ name: string; value: FlagValue; source: string }> = [];
    for (const [name, def] of this.flags) {
      result.push({ name, value: def.value, source: def.source });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Format as a human-readable summary.
   */
  formatSummary(): string {
    const entries = this.list();
    const enabled = entries.filter(e => e.value === true);
    const disabled = entries.filter(e => e.value === false);
    const other = entries.filter(e => typeof e.value !== "boolean");

    const lines: string[] = [`Feature flags: ${entries.length} total`];
    if (enabled.length > 0) {
      lines.push(`  ✓ Enabled: ${enabled.map(e => e.name).join(", ")}`);
    }
    if (disabled.length > 0) {
      lines.push(`  ✗ Disabled: ${disabled.map(e => e.name).join(", ")}`);
    }
    for (const e of other) {
      lines.push(`  ${e.name} = ${e.value} (${e.source})`);
    }
    return lines.join("\n");
  }

  // =========================================================================
  // Private
  // =========================================================================

  private async loadLocal(): Promise<void> {
    try {
      const content = await readFile(this.localPath, "utf8");
      const data = JSON.parse(content) as Record<string, FlagValue>;
      for (const [key, value] of Object.entries(data)) {
        // Don't override env-sourced flags
        const existing = this.flags.get(key);
        if (existing?.source === "env") continue;
        this.flags.set(key, {
          value,
          source: "local",
          updatedAt: new Date().toISOString()
        });
      }
    } catch {
      // No local config — fine
    }
  }

  private async persistLocal(): Promise<void> {
    const data: Record<string, FlagValue> = {};
    for (const [name, def] of this.flags) {
      if (def.source === "local") {
        data[name] = def.value;
      }
    }
    await mkdir(dirname(this.localPath), { recursive: true });
    await writeFile(this.localPath, JSON.stringify(data, null, 2), "utf8");
  }

  private async fetchRemote(): Promise<void> {
    if (!this.remoteUrl) return;

    const now = Date.now();
    if (now - this.lastRemoteFetch < this.refreshIntervalMs) return;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);

      const response = await fetch(this.remoteUrl, {
        signal: controller.signal,
        headers: { accept: "application/json" }
      });
      clearTimeout(timeout);

      if (!response.ok) return;

      const data = (await response.json()) as Record<string, FlagValue>;
      for (const [key, value] of Object.entries(data)) {
        // Remote overrides build and local, but not env
        const existing = this.flags.get(key);
        if (existing?.source === "env") continue;
        this.flags.set(key, {
          value,
          source: "remote",
          updatedAt: new Date().toISOString()
        });
      }

      this.lastRemoteFetch = now;
    } catch {
      // Remote fetch failed — use cached values
    }
  }

  private parseValue(raw: string): FlagValue {
    if (raw === "true") return true;
    if (raw === "false") return false;
    const num = Number(raw);
    if (!isNaN(num)) return num;
    return raw;
  }
}
