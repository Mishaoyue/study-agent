import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { ToolDefinition, ToolResult } from "../types.js";

/**
 * Minimal MCP (Model Context Protocol) client that communicates with an
 * MCP server over stdio using JSON-RPC 2.0.
 *
 * Supports:
 *   - initialize handshake
 *   - tools/list  → discover remote tools
 *   - tools/call  → invoke a remote tool
 *
 * Each remote tool is wrapped as a ToolDefinition so it can be registered
 * in the ToolRegistry alongside built-in tools.
 */

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: string;
  method: string;
  params?: Record<string, unknown>;
};

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type McpToolSchema = {
  name: string;
  description?: string;
  inputSchema?: {
    type: string;
    properties?: Record<string, unknown>;
    required?: string[];
  };
};

export class McpClient {
  private process: ChildProcess | null = null;
  private readonly pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private buffer = "";
  private readonly serverName: string;

  constructor(
    private readonly command: string,
    private readonly args: string[] = [],
    private readonly env?: Record<string, string>
  ) {
    this.serverName = command.split("/").pop() ?? command;
  }

  async connect(): Promise<void> {
    this.process = spawn(this.command, this.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...this.env }
    });

    this.process.stdout?.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString();
      this.processBuffer();
    });

    this.process.on("error", (error) => {
      for (const [, pending] of this.pending) {
        pending.reject(error);
      }
      this.pending.clear();
    });

    this.process.on("exit", () => {
      for (const [, pending] of this.pending) {
        pending.reject(new Error("MCP server process exited."));
      }
      this.pending.clear();
    });

    // Initialize handshake
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "clean-agent", version: "0.1.0" }
    });

    // Send initialized notification
    this.notify("notifications/initialized", {});
  }

  async listTools(): Promise<McpToolSchema[]> {
    const result = (await this.request("tools/list", {})) as {
      tools?: McpToolSchema[];
    };
    return result.tools ?? [];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ content: Array<{ type: string; text?: string }> }> {
    const result = (await this.request("tools/call", {
      name,
      arguments: args
    })) as { content: Array<{ type: string; text?: string }> };
    return result;
  }

  /**
   * Discover remote tools and wrap each as a ToolDefinition.
   * Tool names are prefixed with `mcp_{serverName}_` to avoid collisions.
   */
  async discoverTools(): Promise<ToolDefinition[]> {
    const schemas = await this.listTools();
    return schemas.map((schema) => this.wrapTool(schema));
  }

  disconnect(): void {
    if (this.process) {
      this.process.kill("SIGTERM");
      this.process = null;
    }
  }

  // --- private ---

  private wrapTool(schema: McpToolSchema): ToolDefinition {
    const prefix = `mcp_${this.serverName}_`;
    const client = this;

    return {
      name: `${prefix}${schema.name}`,
      description: `[MCP: ${this.serverName}] ${schema.description ?? schema.name}`,
      inputSchema: {
        required: schema.inputSchema?.required ?? []
      },
      async execute(input): Promise<ToolResult> {
        try {
          const result = await client.callTool(schema.name, input);
          const text = result.content
            .filter((c) => c.type === "text" && c.text)
            .map((c) => c.text)
            .join("\n");
          return { ok: true, content: text || "(no output)" };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          return { ok: false, content: message };
        }
      }
    };
  }

  private async request(
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    const id = randomUUID();
    const message: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      params
    };

    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send(message);

      // Timeout after 30 seconds
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`MCP request "${method}" timed out.`));
        }
      }, 30_000);
    });
  }

  private notify(method: string, params: Record<string, unknown>): void {
    const message = {
      jsonrpc: "2.0" as const,
      method,
      params
    };
    this.send(message);
  }

  private send(message: object): void {
    if (!this.process?.stdin?.writable) {
      throw new Error("MCP server is not connected.");
    }
    const json = JSON.stringify(message);
    this.process.stdin.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);
  }

  private processBuffer(): void {
    // Parse Content-Length delimited JSON-RPC messages
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;

      const header = this.buffer.slice(0, headerEnd);
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        // Skip malformed header
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }

      const length = parseInt(match[1], 10);
      const bodyStart = headerEnd + 4;

      if (this.buffer.length < bodyStart + length) break;

      const body = this.buffer.slice(bodyStart, bodyStart + length);
      this.buffer = this.buffer.slice(bodyStart + length);

      try {
        const parsed = JSON.parse(body) as JsonRpcResponse;
        if (parsed.id && this.pending.has(parsed.id)) {
          const pending = this.pending.get(parsed.id)!;
          this.pending.delete(parsed.id);

          if (parsed.error) {
            pending.reject(
              new Error(`MCP error ${parsed.error.code}: ${parsed.error.message}`)
            );
          } else {
            pending.resolve(parsed.result);
          }
        }
      } catch {
        // skip malformed messages
      }
    }
  }
}
