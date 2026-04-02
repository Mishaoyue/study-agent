import type { ToolDefinition } from "../../types.js";

export class ToolDiscoveryService {
  private readonly tools: ToolDefinition[];

  constructor(tools: ToolDefinition[]) {
    this.tools = tools;
  }

  search(query?: string): ToolDefinition[] {
    if (!query) {
      return [...this.tools].sort((left, right) => left.name.localeCompare(right.name));
    }

    const lower = query.toLowerCase();
    return this.tools
      .filter(tool =>
        tool.name.toLowerCase().includes(lower) ||
        tool.description.toLowerCase().includes(lower)
      )
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  format(query?: string): string {
    const tools = this.search(query);
    if (tools.length === 0) {
      return query ? `No tools matched "${query}".` : "No tools registered.";
    }

    return [
      "Tool Catalog",
      ...tools.map(tool => `  ${tool.name} - ${tool.description}`)
    ].join("\n");
  }
}
