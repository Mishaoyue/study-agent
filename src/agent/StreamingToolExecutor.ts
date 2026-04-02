import type { ToolCall, ToolResult, ToolExecutionContext, ToolDefinition } from "../types.js";
import type { ToolRegistry } from "./ToolRegistry.js";

/**
 * Executes tool calls in parallel as they arrive from a streaming LLM response.
 *
 * Design (mirrors Claude Code's StreamingToolExecutor):
 *   - As each tool_use block completes during streaming, it is submitted immediately.
 *   - Concurrency-safe tools run in parallel; unsafe tools are queued sequentially.
 *   - Results are collected and returned in the original call order.
 */

type PendingTool = {
  index: number;
  toolCall: ToolCall;
  promise: Promise<ToolResult>;
};

type CompletedTool = {
  index: number;
  toolCall: ToolCall;
  result: ToolResult;
};

// Tools that are known to be safe for concurrent execution
const CONCURRENCY_SAFE_TOOLS = new Set([
  "read_file",
  "glob_files",
  "grep_text",
  "web_fetch",
  "web_search",
  "tasks_list",
  "task_get",
  "notebook_edit",  // read operation only
]);

export class StreamingToolExecutor {
  private readonly toolRegistry: ToolRegistry;
  private readonly context: ToolExecutionContext;
  private readonly pending: PendingTool[] = [];
  private readonly completed: CompletedTool[] = [];
  private nextIndex = 0;
  private activeMutations = 0;
  private readonly mutationQueue: Array<() => void> = [];

  constructor(toolRegistry: ToolRegistry, context: ToolExecutionContext) {
    this.toolRegistry = toolRegistry;
    this.context = context;
  }

  /**
   * Submit a tool call for execution. If the tool is concurrency-safe,
   * it starts immediately. Otherwise it waits for prior mutations to finish.
   */
  addTool(toolCall: ToolCall): void {
    const index = this.nextIndex++;
    const tool = this.toolRegistry.get(toolCall.toolName);
    const isSafe = tool ? this.isConcurrencySafe(tool, toolCall) : false;

    if (isSafe) {
      // Execute immediately in parallel
      const promise = this.executeTool(toolCall);
      this.pending.push({ index, toolCall, promise });
      void promise.then((result) => {
        this.completed.push({ index, toolCall, result });
      });
    } else {
      // Queue behind any in-flight mutations
      const promise = new Promise<ToolResult>((resolve) => {
        const execute = () => {
          this.activeMutations++;
          void this.executeTool(toolCall).then((result) => {
            this.activeMutations--;
            this.completed.push({ index, toolCall, result });
            resolve(result);
            // Kick the next queued mutation
            this.drainMutationQueue();
          });
        };

        if (this.activeMutations === 0) {
          execute();
        } else {
          this.mutationQueue.push(execute);
        }
      });
      this.pending.push({ index, toolCall, promise });
    }
  }

  /**
   * Get results that have completed since the last call.
   * Results are returned in submission order.
   */
  getCompletedResults(): CompletedTool[] {
    // Sort by original index and drain
    this.completed.sort((a, b) => a.index - b.index);
    return this.completed.splice(0);
  }

  /**
   * Wait for ALL pending tools to complete and return results in order.
   */
  async getRemainingResults(): Promise<CompletedTool[]> {
    await Promise.all(this.pending.map((p) => p.promise));
    const all = [...this.completed];
    this.completed.length = 0;
    all.sort((a, b) => a.index - b.index);
    return all;
  }

  /**
   * Discard all pending work (used on abort/error).
   */
  discard(): void {
    this.pending.length = 0;
    this.completed.length = 0;
    this.mutationQueue.length = 0;
  }

  get pendingCount(): number {
    return this.pending.length - this.completed.length;
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  private isConcurrencySafe(tool: ToolDefinition, _toolCall: ToolCall): boolean {
    // Check the static safe list
    if (CONCURRENCY_SAFE_TOOLS.has(tool.name)) return true;

    // MCP tools are assumed safe (read-only remote)
    if (tool.name.startsWith("mcp_")) return true;

    // Skill tools are assumed unsafe (may write)
    if (tool.name.startsWith("skill_")) return false;

    return false;
  }

  private async executeTool(toolCall: ToolCall): Promise<ToolResult> {
    try {
      return await this.toolRegistry.execute(
        toolCall.toolName,
        toolCall.input,
        this.context
      );
    } catch (error) {
      return {
        ok: false,
        content: error instanceof Error ? error.message : String(error)
      };
    }
  }

  private drainMutationQueue(): void {
    if (this.activeMutations === 0 && this.mutationQueue.length > 0) {
      const next = this.mutationQueue.shift();
      if (next) next();
    }
  }
}
