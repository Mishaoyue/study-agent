import type { ToolDefinition } from "../types.js";

export const toolSearchTool: ToolDefinition = {
  name: "tool_search",
  description: "Search the available tool catalog by name or description.",
  async execute(input, context) {
    const query = String(input.query ?? "").trim().toLowerCase();
    const toolRegistry = (context as Record<string, unknown>).toolRegistry as
      | { list(): Array<{ name: string; description: string }> }
      | undefined;

    if (!toolRegistry) {
      return { ok: false, content: "Tool registry is not available in this runtime." };
    }

    const matches = toolRegistry
      .list()
      .filter(tool =>
        !query ||
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query)
      );

    if (matches.length === 0) {
      return { ok: true, content: query ? `No tools matched "${query}".` : "No tools registered." };
    }

    return {
      ok: true,
      content: matches
        .map(tool => `${tool.name}: ${tool.description}`)
        .join("\n")
    };
  }
};
