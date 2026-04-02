import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ToolDefinition, ToolExecutionContext, ToolResult } from "../types.js";
import type { SlashCommand } from "../commands/CommandRegistry.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Skill manifests can be JSON (skill.json) or Markdown with YAML frontmatter
 * (skill.md / *.skill.md).
 *
 * YAML frontmatter format:
 * ```
 * ---
 * name: my-skill
 * description: Does something useful
 * version: 1.0.0
 * include:
 *   - ./shared/helpers.md
 * parameters:
 *   project_name: default-project
 * tools:
 *   - name: my_tool
 *     description: Runs a thing
 *     command: "node run.js"
 *     required: [input]
 * commands:
 *   - name: my-cmd
 *     description: A slash command
 *     command: "echo hello"
 * ---
 *
 * # Skill body (injected into tool prompts)
 * Additional instructions for the skill...
 * ```
 */

type ToolManifest = {
  name: string;
  description: string;
  command: string;
  required?: string[];
};

type CommandManifest = {
  name: string;
  description: string;
  command: string;
};

type SkillManifest = {
  name: string;
  description?: string;
  version?: string;
  include?: string[];
  parameters?: Record<string, string>;
  tools?: ToolManifest[];
  commands?: CommandManifest[];
  /** Markdown body (for frontmatter skills). Injected as tool context. */
  body?: string;
};

export type LoadedSkill = {
  name: string;
  description: string;
  version: string;
  tools: ToolDefinition[];
  commands: SlashCommand[];
  path: string;
  /** Resolved body with includes and parameter substitutions applied. */
  body?: string;
};

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

export class SkillLoader {
  /**
   * Scan a directory for skill folders. Supports both:
   *   - JSON manifests: skill.json
   *   - YAML frontmatter: skill.md or *.skill.md
   */
  async loadFromDirectory(dir: string): Promise<LoadedSkill[]> {
    const loaded: LoadedSkill[] = [];

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const skillDir = join(dir, entry.name);
      let skill: LoadedSkill | null = null;

      // Try YAML frontmatter first (skill.md)
      skill = await this.tryLoadFrontmatter(join(skillDir, "skill.md"), skillDir);

      // Try *.skill.md files
      if (!skill) {
        try {
          const files = await readdir(skillDir);
          const skillMd = files.find(f => f.endsWith(".skill.md"));
          if (skillMd) {
            skill = await this.tryLoadFrontmatter(join(skillDir, skillMd), skillDir);
          }
        } catch { /* ignore */ }
      }

      // Fallback to JSON manifest
      if (!skill) {
        skill = await this.tryLoadJson(join(skillDir, "skill.json"), skillDir);
      }

      if (skill) loaded.push(skill);
    }

    return loaded;
  }

  async loadFromManifest(manifestPath: string): Promise<LoadedSkill | null> {
    const skillDir = dirname(manifestPath);
    if (manifestPath.endsWith(".md")) {
      return this.tryLoadFrontmatter(manifestPath, skillDir);
    }
    return this.tryLoadJson(manifestPath, skillDir);
  }

  // =========================================================================
  // JSON manifest loading
  // =========================================================================

  private async tryLoadJson(jsonPath: string, skillDir: string): Promise<LoadedSkill | null> {
    try {
      const content = await readFile(jsonPath, "utf8");
      const manifest = JSON.parse(content) as SkillManifest;
      if (!manifest.name) return null;
      return this.buildSkill(manifest, skillDir);
    } catch {
      return null;
    }
  }

  // =========================================================================
  // YAML frontmatter loading
  // =========================================================================

  private async tryLoadFrontmatter(mdPath: string, skillDir: string): Promise<LoadedSkill | null> {
    try {
      const raw = await readFile(mdPath, "utf8");
      const { frontmatter, body } = parseFrontmatter(raw);
      if (!frontmatter || !frontmatter.name) return null;

      const manifest: SkillManifest = {
        name: String(frontmatter.name),
        description: frontmatter.description ? String(frontmatter.description) : undefined,
        version: frontmatter.version ? String(frontmatter.version) : undefined,
        include: Array.isArray(frontmatter.include) ? frontmatter.include.map(String) : undefined,
        parameters: frontmatter.parameters && typeof frontmatter.parameters === "object"
          ? frontmatter.parameters as Record<string, string>
          : undefined,
        tools: Array.isArray(frontmatter.tools) ? frontmatter.tools as ToolManifest[] : undefined,
        commands: Array.isArray(frontmatter.commands) ? frontmatter.commands as CommandManifest[] : undefined,
        body
      };

      // Process includes
      if (manifest.include && manifest.include.length > 0) {
        const included = await this.resolveIncludes(manifest.include, skillDir);
        manifest.body = [manifest.body ?? "", ...included].filter(Boolean).join("\n\n");
      }

      // Apply parameter substitution
      if (manifest.parameters && manifest.body) {
        manifest.body = substituteParameters(manifest.body, manifest.parameters);
      }

      // Also substitute in tool/command descriptions and commands
      if (manifest.parameters) {
        for (const tool of manifest.tools ?? []) {
          tool.description = substituteParameters(tool.description, manifest.parameters);
          tool.command = substituteParameters(tool.command, manifest.parameters);
        }
        for (const cmd of manifest.commands ?? []) {
          cmd.description = substituteParameters(cmd.description, manifest.parameters);
          cmd.command = substituteParameters(cmd.command, manifest.parameters);
        }
      }

      return this.buildSkill(manifest, skillDir);
    } catch {
      return null;
    }
  }

  // =========================================================================
  // Include resolution
  // =========================================================================

  private async resolveIncludes(paths: string[], skillDir: string): Promise<string[]> {
    const results: string[] = [];
    const visited = new Set<string>();

    for (const p of paths) {
      const resolved = resolve(skillDir, p);
      if (visited.has(resolved)) continue;
      visited.add(resolved);

      try {
        const content = await readFile(resolved, "utf8");
        // If the included file itself has frontmatter, strip it and use body only
        const { body } = parseFrontmatter(content);
        results.push(body || content);
      } catch {
        // Skip missing includes
      }
    }

    return results;
  }

  // =========================================================================
  // Build LoadedSkill from manifest
  // =========================================================================

  private buildSkill(manifest: SkillManifest, skillDir: string): LoadedSkill {
    const tools = (manifest.tools ?? []).map(t =>
      this.wrapCommandTool(t, skillDir, manifest.name, manifest.body)
    );

    const commands = (manifest.commands ?? []).map(c =>
      this.wrapSlashCommand(c, skillDir)
    );

    return {
      name: manifest.name,
      description: manifest.description ?? manifest.name,
      version: manifest.version ?? "0.0.0",
      tools,
      commands,
      path: skillDir,
      body: manifest.body
    };
  }

  // =========================================================================
  // Tool / command wrappers
  // =========================================================================

  private wrapCommandTool(
    def: ToolManifest,
    skillDir: string,
    skillName: string,
    body?: string
  ): ToolDefinition {
    const bodyContext = body ? `\n\nSkill context:\n${body}` : "";

    return {
      name: `skill_${skillName}_${def.name}`,
      description: `[Skill: ${skillName}] ${def.description}${bodyContext ? " (has skill context)" : ""}`,
      inputSchema: { required: def.required ?? [] },
      async execute(
        input: Record<string, unknown>,
        context: ToolExecutionContext
      ): Promise<ToolResult> {
        const { execFile } = await import("node:child_process");
        const { promisify } = await import("node:util");
        const execFileAsync = promisify(execFile);

        const env: Record<string, string> = {
          ...(process.env as Record<string, string>),
          SKILL_INPUT: JSON.stringify(input),
          SKILL_DIR: skillDir,
          SKILL_CWD: context.cwd,
          SKILL_CONTEXT: bodyContext
        };

        try {
          const { stdout, stderr } = await execFileAsync(
            "bash",
            ["-lc", def.command],
            { cwd: skillDir, env, maxBuffer: 1024 * 1024, timeout: 60_000 }
          );

          const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
          return { ok: true, content: output || "(no output)" };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { ok: false, content: message };
        }
      }
    };
  }

  private wrapSlashCommand(
    def: CommandManifest,
    skillDir: string
  ): SlashCommand {
    return {
      name: def.name,
      description: def.description,
      async execute({ args, stdout: out }) {
        const { execFile } = await import("node:child_process");
        const { promisify } = await import("node:util");
        const execFileAsync = promisify(execFile);

        const env: Record<string, string> = {
          ...(process.env as Record<string, string>),
          SKILL_ARGS: args,
          SKILL_DIR: skillDir
        };

        try {
          const { stdout: cmdOut, stderr } = await execFileAsync(
            "bash",
            ["-lc", def.command],
            { cwd: skillDir, env, maxBuffer: 512 * 1024, timeout: 30_000 }
          );

          const output = [cmdOut.trim(), stderr.trim()].filter(Boolean).join("\n");
          out.write(`${output}\n`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          out.write(`Skill command error: ${message}\n`);
        }
      }
    };
  }
}

// ---------------------------------------------------------------------------
// YAML frontmatter parser (minimal, no yaml dependency)
// ---------------------------------------------------------------------------

function parseFrontmatter(raw: string): {
  frontmatter: Record<string, unknown> | null;
  body: string;
} {
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith("---")) {
    return { frontmatter: null, body: raw };
  }

  const endIndex = trimmed.indexOf("\n---", 3);
  if (endIndex === -1) {
    return { frontmatter: null, body: raw };
  }

  const yamlBlock = trimmed.slice(4, endIndex);
  const body = trimmed.slice(endIndex + 4).trim();

  try {
    const frontmatter = parseSimpleYaml(yamlBlock);
    return { frontmatter, body };
  } catch {
    return { frontmatter: null, body: raw };
  }
}

/**
 * Minimal YAML-like parser. Handles:
 *   - key: value (strings, numbers, booleans)
 *   - key:\n  - item (arrays)
 *   - key:\n  subkey: value (nested objects, 1 level)
 *   - Quoted strings
 */
function parseSimpleYaml(yaml: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = yaml.split("\n");
  let currentKey = "";
  let currentArray: unknown[] | null = null;
  let currentObject: Record<string, string> | null = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();

    // Array item
    if (/^\s{2,}-\s/.test(trimmed) && currentKey) {
      const value = trimmed.replace(/^\s*-\s*/, "").trim();
      if (!currentArray) {
        currentArray = [];
        result[currentKey] = currentArray;
      }
      // Try to parse as object (name: value on array items)
      if (value.includes(":") && !value.startsWith('"') && !value.startsWith("'")) {
        const obj: Record<string, unknown> = {};
        // Parse inline mapping
        const parts = value.split(/,\s*/);
        for (const part of parts) {
          const colonIdx = part.indexOf(":");
          if (colonIdx > 0) {
            const k = part.slice(0, colonIdx).trim();
            const v = parseYamlValue(part.slice(colonIdx + 1).trim());
            obj[k] = v;
          }
        }
        if (Object.keys(obj).length > 0) {
          currentArray.push(obj);
        } else {
          currentArray.push(parseYamlValue(value));
        }
      } else {
        currentArray.push(parseYamlValue(value));
      }
      continue;
    }

    // Nested object property (2-space indent)
    if (/^\s{2,}\w/.test(trimmed) && currentKey && !currentArray) {
      const match = trimmed.match(/^\s+(\w[\w-]*)\s*:\s*(.*)/);
      if (match) {
        if (!currentObject) {
          currentObject = {};
          result[currentKey] = currentObject;
        }
        currentObject[match[1]] = match[2].trim();
      }
      continue;
    }

    // Top-level key: value
    const topMatch = trimmed.match(/^(\w[\w-]*)\s*:\s*(.*)/);
    if (topMatch) {
      // Flush previous array/object
      currentArray = null;
      currentObject = null;
      currentKey = topMatch[1];
      const rawValue = topMatch[2].trim();

      if (rawValue === "" || rawValue === "|" || rawValue === ">") {
        // Value will be filled by indented lines below
        continue;
      }

      // Array inline: [a, b, c]
      if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
        const items = rawValue.slice(1, -1).split(",").map(s => parseYamlValue(s.trim()));
        result[currentKey] = items;
        currentKey = "";
        continue;
      }

      result[currentKey] = parseYamlValue(rawValue);
      currentKey = "";
    }
  }

  return result;
}

function parseYamlValue(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null" || raw === "~") return null;

  // Quoted string
  if ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1);
  }

  // Number
  const num = Number(raw);
  if (!isNaN(num) && raw !== "") return num;

  return raw;
}

/**
 * Substitute {{param}} placeholders in text.
 */
function substituteParameters(text: string, params: Record<string, string>): string {
  let result = text;
  for (const [key, value] of Object.entries(params)) {
    result = result.split(`{{${key}}}`).join(value);
  }
  return result;
}
