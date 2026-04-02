import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export type AgentProfile = {
  name: string;
  description: string;
  systemPrompt?: string;
  allowedTools?: string[];
};

export class AgentProfileLoader {
  async loadFromDirectory(dir: string): Promise<AgentProfile[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    const profiles: AgentProfile[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) {
        continue;
      }

      const profile = await this.loadFromFile(join(dir, entry.name));
      if (profile) {
        profiles.push(profile);
      }
    }

    return profiles.sort((left, right) => left.name.localeCompare(right.name));
  }

  async loadFromFile(path: string): Promise<AgentProfile | null> {
    try {
      const content = await readFile(path, "utf8");
      const parsed = JSON.parse(content) as Record<string, unknown>;
      if (typeof parsed.name !== "string" || parsed.name.trim() === "") {
        return null;
      }

      return {
        name: parsed.name.trim(),
        description:
          typeof parsed.description === "string" && parsed.description.trim() !== ""
            ? parsed.description.trim()
            : parsed.name.trim(),
        systemPrompt:
          typeof parsed.systemPrompt === "string" && parsed.systemPrompt.trim() !== ""
            ? parsed.systemPrompt.trim()
            : undefined,
        allowedTools: Array.isArray(parsed.allowedTools)
          ? parsed.allowedTools.map(value => String(value)).filter(Boolean)
          : undefined
      };
    } catch {
      return null;
    }
  }
}
