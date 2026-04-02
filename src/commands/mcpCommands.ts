import type { SlashCommand } from "./CommandRegistry.js";
import type { McpManager } from "../mcp/McpManager.js";

export function createMcpCommands(mcpManager: McpManager): SlashCommand[] {
  const mcpConnectCommand: SlashCommand = {
    name: "mcp-connect",
    description: "Connect to an MCP server: /mcp-connect <name> <command> [args...]",
    async execute({ args, stdout }) {
      const parts = args.split(/\s+/);
      if (parts.length < 2) {
        stdout.write("Usage: /mcp-connect <name> <command> [args...]\n");
        return;
      }

      const [name, command, ...serverArgs] = parts;
      try {
        const tools = await mcpManager.connect(name, {
          command,
          args: serverArgs
        });
        stdout.write(
          `Connected to "${name}". Registered ${tools.length} tool(s):\n`
        );
        for (const tool of tools) {
          stdout.write(`  - ${tool.name}: ${tool.description}\n`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        stdout.write(`Failed to connect: ${message}\n`);
      }
    }
  };

  const mcpDisconnectCommand: SlashCommand = {
    name: "mcp-disconnect",
    description: "Disconnect from an MCP server: /mcp-disconnect <name>",
    async execute({ args, stdout }) {
      const name = args.trim();
      if (!name) {
        stdout.write("Usage: /mcp-disconnect <name>\n");
        return;
      }

      const disconnected = mcpManager.disconnect(name);
      stdout.write(
        disconnected
          ? `Disconnected from "${name}".\n`
          : `Server "${name}" not found.\n`
      );
    }
  };

  const mcpListCommand: SlashCommand = {
    name: "mcp-list",
    description: "List connected MCP servers",
    async execute({ stdout }) {
      const servers = mcpManager.list();
      if (servers.length === 0) {
        stdout.write("No MCP servers connected.\n");
        return;
      }

      stdout.write("Connected MCP servers:\n");
      for (const name of servers) {
        stdout.write(`  - ${name}\n`);
      }
    }
  };

  return [mcpConnectCommand, mcpDisconnectCommand, mcpListCommand];
}
