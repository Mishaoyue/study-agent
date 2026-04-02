import { McpClient } from "./McpClient.js";
import type { ToolDefinition } from "../types.js";
import type { ToolRegistry } from "../agent/ToolRegistry.js";

export type McpServerConfig = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
};

/**
 * Manages multiple MCP server connections and their tool registrations.
 */
export class McpManager {
  private readonly clients = new Map<string, McpClient>();
  private readonly toolRegistry: ToolRegistry;

  constructor(toolRegistry: ToolRegistry) {
    this.toolRegistry = toolRegistry;
  }

  /**
   * Connect to an MCP server, discover its tools, and register them.
   */
  async connect(name: string, config: McpServerConfig): Promise<ToolDefinition[]> {
    if (this.clients.has(name)) {
      throw new Error(`MCP server "${name}" is already connected.`);
    }

    const client = new McpClient(config.command, config.args ?? [], config.env);
    await client.connect();
    this.clients.set(name, client);

    const tools = await client.discoverTools();
    for (const tool of tools) {
      this.toolRegistry.register(tool);
    }

    return tools;
  }

  /**
   * Disconnect from an MCP server.
   */
  disconnect(name: string): boolean {
    const client = this.clients.get(name);
    if (!client) return false;

    client.disconnect();
    this.clients.delete(name);
    return true;
  }

  /**
   * Disconnect all servers.
   */
  disconnectAll(): void {
    for (const [, client] of this.clients) {
      client.disconnect();
    }
    this.clients.clear();
  }

  /**
   * List connected servers.
   */
  list(): string[] {
    return Array.from(this.clients.keys());
  }
}
