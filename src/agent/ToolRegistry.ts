import type {
  ToolDefinition,
  ToolExecutionContext,
  ToolResult
} from "../types.js";

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  list(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }

  subset(allowedNames: string[]): ToolRegistry {
    const next = new ToolRegistry();
    const allowed = new Set(allowedNames);
    for (const tool of this.tools.values()) {
      if (allowed.has(tool.name)) {
        next.register(tool);
      }
    }
    return next;
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  async execute(
    name: string,
    input: Record<string, unknown>,
    context: ToolExecutionContext
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        ok: false,
        content: `Unknown tool: ${name}`
      };
    }

    const validation = this.validateInput(tool, input);
    if (!validation.ok) {
      return validation;
    }

    return tool.execute(input, context);
  }

  private validateInput(
    tool: ToolDefinition,
    input: Record<string, unknown>
  ): ToolResult {
    const required = tool.inputSchema?.required ?? [];
    const missing = required.filter(key => {
      const value = input[key];
      return value === undefined || value === null || String(value).trim() === "";
    });

    if (missing.length > 0) {
      return {
        ok: false,
        content: `Invalid input for ${tool.name}. Missing required fields: ${missing.join(", ")}`
      };
    }

    return { ok: true, content: "" };
  }
}
