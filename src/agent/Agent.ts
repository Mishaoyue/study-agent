import type { ModelClient } from "../model/ModelClient.js";
import type { AgentEvent, ChatMessage, ToolCall, ToolExecutionContext } from "../types.js";
import { loadProjectContext } from "../context/projectContext.js";
import { ContextCompressor } from "./ContextCompressor.js";
import { CostTracker } from "./CostTracker.js";
import type { ExperienceManager } from "../experience/ExperienceManager.js";
import type { TransferDecision } from "../experience/types.js";
import type { HookRegistry } from "../hooks/HookRegistry.js";
import type { MemoryManager } from "../memory/MemoryManager.js";
import { PermissionGate } from "./PermissionGate.js";
import { SessionStore } from "./SessionStore.js";
import { StreamingToolExecutor } from "./StreamingToolExecutor.js";
import { ToolRegistry } from "./ToolRegistry.js";

function now(): string {
  return new Date().toISOString();
}

export class Agent {
  private readonly modelClient: ModelClient;
  private readonly toolRegistry: ToolRegistry;
  private readonly permissionGate: PermissionGate;
  private readonly sessionStore: SessionStore;
  private sessionId: string;
  private readonly executionContext: ToolExecutionContext;
  private readonly compressor: ContextCompressor;
  private readonly costTracker: CostTracker;
  private readonly hookRegistry?: HookRegistry;
  private readonly memoryManager?: MemoryManager;
  private readonly experienceManager?: ExperienceManager;
  private currentTransferDecision: TransferDecision | null = null;
  private messages: ChatMessage[] = [];
  private readonly maxSteps = 6;

  constructor(input: {
    modelClient: ModelClient;
    toolRegistry: ToolRegistry;
    permissionGate: PermissionGate;
    sessionStore: SessionStore;
    sessionId: string;
    executionContext: ToolExecutionContext;
    hookRegistry?: HookRegistry;
    memoryManager?: MemoryManager;
    experienceManager?: ExperienceManager;
  }) {
    this.modelClient = input.modelClient;
    this.toolRegistry = input.toolRegistry;
    this.permissionGate = input.permissionGate;
    this.sessionStore = input.sessionStore;
    this.sessionId = input.sessionId;
    this.executionContext = input.executionContext;
    this.compressor = new ContextCompressor();
    this.costTracker = new CostTracker();
    this.hookRegistry = input.hookRegistry;
    this.memoryManager = input.memoryManager;
    this.experienceManager = input.experienceManager;
  }

  async init(): Promise<string[]> {
    this.messages = await this.sessionStore.load(this.sessionId);

    if (this.messages.length === 0) {
      const projectCtx = await this.ensureSystemMessage();
      await this.persist();
      return projectCtx.loadedFiles;
    }
    return [];
  }

  async *handleUserInputStream(content: string): AsyncGenerator<AgentEvent, ChatMessage[]> {
    const emitted: ChatMessage[] = [];

    // Auto-compress if approaching token limits
    if (await this.compact()) {
      yield { type: "status", message: "Context compressed to fit within token limits." };
    }

    const userMessage: ChatMessage = {
      role: "user",
      content,
      timestamp: now()
    };
    this.messages.push(userMessage);
    emitted.push(userMessage);

    // Experience transfer: check if historical experience applies to this task
    this.currentTransferDecision = null;
    if (this.experienceManager) {
      const cwd = this.executionContext.cwd;
      const decision = this.experienceManager.prepareTransfer({
        taskGoal: content,
        tools: this.toolRegistry.list(),
        workspaceTags: [cwd],
        constraints: []
      });
      if (decision) {
        this.currentTransferDecision = decision;
        const transferPrompt = this.experienceManager.buildTransferPrompt(decision);
        const transferMessage: ChatMessage = {
          role: "system",
          content: transferPrompt,
          timestamp: now()
        };
        this.messages.push(transferMessage);
        yield { type: "status", message: `Experience transfer: matched ${decision.experienceId} (score ${decision.matchScore.toFixed(2)})` };
      }
    }

    for (let step = 0; step < this.maxSteps; step += 1) {
      yield {
        type: "status",
        message: step === 0 ? "thinking" : `thinking (step ${step + 1})`
      };

      let response;
      try {
        response = await this.callModel();
      } catch (error) {
        const failure: ChatMessage = {
          role: "assistant",
          content:
            error instanceof Error
              ? `Model error: ${error.message}`
              : `Model error: ${String(error)}`,
          timestamp: now()
        };
        this.messages.push(failure);
        emitted.push(failure);
        yield { type: "message", message: failure };
        break;
      }

      // Note: streaming tokens are raw JSON fragments (not human-readable),
      // so we skip yielding them. The parsed message is emitted below.

      const assistantMessage: ChatMessage = {
        role: "assistant",
        content: response.result.message,
        timestamp: now()
      };
      this.messages.push(assistantMessage);
      emitted.push(assistantMessage);
      yield { type: "message", message: assistantMessage };

      if (response.result.toolCalls.length === 0) {
        break;
      }

      // Phase 1: Permission checks and hook validation (sequential, may need user input)
      const approvedCalls: Array<{ toolCall: ToolCall; toolInput: Record<string, unknown> }> = [];

      for (const toolCall of response.result.toolCalls) {
        const tool = this.toolRegistry.get(toolCall.toolName);
        if (!tool) {
          const missing: ChatMessage = {
            role: "tool",
            name: toolCall.toolName,
            content: `Unknown tool: ${toolCall.toolName}`,
            timestamp: now()
          };
          this.messages.push(missing);
          emitted.push(missing);
          yield { type: "message", message: missing };
          continue;
        }

        const permission = this.permissionGate.canUse(tool);
        if (!permission.allowed) {
          if (this.permissionGate.needsInteractiveApproval(permission)) {
            const approved = await this.permissionGate.requestApproval(tool, toolCall);
            if (!approved) {
              const denied: ChatMessage = {
                role: "tool",
                name: tool.name,
                content: "User denied permission.",
                timestamp: now()
              };
              this.messages.push(denied);
              emitted.push(denied);
              yield { type: "message", message: denied };
              continue;
            }
          } else if (this.permissionGate.needsBubbleApproval(permission)) {
            const approved = await this.permissionGate.requestBubbleApproval(tool, toolCall);
            if (!approved) {
              const denied: ChatMessage = {
                role: "tool",
                name: tool.name,
                content: "Parent agent denied permission.",
                timestamp: now()
              };
              this.messages.push(denied);
              emitted.push(denied);
              yield { type: "message", message: denied };
              continue;
            }
          } else {
            const denied: ChatMessage = {
              role: "tool",
              name: tool.name,
              content: permission.reason ?? "Permission denied.",
              timestamp: now()
            };
            this.messages.push(denied);
            emitted.push(denied);
            yield { type: "message", message: denied };
            continue;
          }
        }

        const toolInput =
          tool.name === "export_session"
            ? { ...toolCall.input, transcript: this.getMessages() }
            : toolCall.input;

        // PreToolUse hook
        if (this.hookRegistry) {
          const preResult = await this.hookRegistry.execute({
            event: "PreToolUse",
            toolName: tool.name,
            toolInput,
            sessionId: this.sessionId
          });
          if (!preResult.ok) {
            const blocked: ChatMessage = {
              role: "tool",
              name: tool.name,
              content: `Blocked by hook: ${preResult.reason ?? "unknown"}`,
              timestamp: now()
            };
            this.messages.push(blocked);
            emitted.push(blocked);
            yield { type: "message", message: blocked };
            continue;
          }
        }

        approvedCalls.push({ toolCall, toolInput });
      }

      // Phase 2: Execute approved tools in parallel via StreamingToolExecutor
      if (approvedCalls.length > 0) {
        const executor = new StreamingToolExecutor(
          this.toolRegistry,
          this.executionContext
        );

        yield {
          type: "status",
          message: `Running ${approvedCalls.length} tool(s): ${approvedCalls.map(c => c.toolCall.toolName).join(", ")}`
        };

        // Submit all approved tools
        for (const { toolCall, toolInput } of approvedCalls) {
          executor.addTool({ toolName: toolCall.toolName, input: toolInput });
        }

        // Wait for all results
        const results = await executor.getRemainingResults();

        for (const { toolCall, result } of results) {
          // PostToolUse hook
          if (this.hookRegistry) {
            await this.hookRegistry.execute({
              event: "PostToolUse",
              toolName: toolCall.toolName,
              toolInput: toolCall.input,
              toolResult: result,
              sessionId: this.sessionId
            });
          }

          const toolMessage: ChatMessage = {
            role: "tool",
            name: toolCall.toolName,
            content: result.content,
            timestamp: now()
          };
          this.messages.push(toolMessage);
          emitted.push(toolMessage);
          yield { type: "message", message: toolMessage };
        }
      }
    }

    // Experience feedback: report outcome to RepairEngine
    if (this.experienceManager) {
      const toolResults = emitted
        .filter(m => m.role === "tool")
        .map(m => ({
          toolName: m.name ?? "unknown",
          input: {} as Record<string, unknown>,
          result: {
            ok: !m.content.startsWith("Command blocked") &&
                !m.content.startsWith("Unknown tool:") &&
                !m.content.startsWith("Permission denied") &&
                !m.content.startsWith("User denied") &&
                !m.content.startsWith("Blocked by hook") &&
                !m.content.startsWith("Parent agent denied"),
            content: m.content
          }
        }));

      const hasFailure = toolResults.some(t => !t.result.ok);
      const feedback = {
        taskId: `turn_${Date.now()}`,
        experienceId: this.currentTransferDecision?.experienceId,
        skillSequence: [] as string[],
        toolSequence: toolResults,
        success: !hasFailure,
        failureType: hasFailure ? "tool_execution_error" : undefined
      };

      const outcome = this.experienceManager.reportOutcome(feedback);
      if (outcome.repairResult) {
        yield {
          type: "status",
          message: `Repair: [${outcome.repairResult.errorLayer}] ${outcome.repairResult.repairAction}`
        };
      }
      await this.experienceManager.save();
    }

    await this.persist();
    return emitted;
  }

  async handleUserInput(content: string): Promise<ChatMessage[]> {
    const emitted: ChatMessage[] = [];
    for await (const event of this.handleUserInputStream(content)) {
      if (event.type === "message") {
        emitted.push(event.message);
      }
    }
    return emitted;
  }

  getSessionId(): string {
    return this.sessionId;
  }

  getMessages(): ChatMessage[] {
    return [...this.messages];
  }

  async refreshContext(): Promise<string[]> {
    const projectCtx = await this.ensureSystemMessage(true);
    await this.persist();
    return projectCtx.loadedFiles;
  }

  async switchSession(nextSessionId: string): Promise<string[]> {
    this.sessionId = nextSessionId;
    this.messages = await this.sessionStore.load(this.sessionId);
    if (this.messages.length === 0) {
      const projectCtx = await this.ensureSystemMessage();
      await this.persist();
      return projectCtx.loadedFiles;
    }
    return [];
  }

  async compact(force = true): Promise<boolean> {
    if (!force && !this.compressor.shouldCompress(this.messages)) {
      return false;
    }

    const compressed = this.compressor.compress(this.messages);
    const changed =
      compressed.length !== this.messages.length ||
      compressed.some((message, index) => message.content !== this.messages[index]?.content);

    if (!changed) {
      return false;
    }

    this.messages = compressed;
    await this.persist();
    return true;
  }

  async summarizeForDelegation(prompt: string): Promise<string> {
    const response = await this.modelClient.respond({
      messages: [
        {
          role: "system",
          content:
            "You are a delegated subagent. Answer concisely. Use tools only if needed.",
          timestamp: now()
        },
        {
          role: "user",
          content: prompt,
          timestamp: now()
        }
      ],
      tools: this.toolRegistry.list()
    });

    if (response.toolCalls.length === 0) {
      return response.message;
    }

    const parts: string[] = [response.message];
    for (const toolCall of response.toolCalls) {
      const tool = this.toolRegistry.get(toolCall.toolName);
      if (!tool) {
        parts.push(`Unknown tool: ${toolCall.toolName}`);
        continue;
      }

      const permission = this.permissionGate.canUse(tool);
      if (!permission.allowed) {
        parts.push(permission.reason ?? `Permission denied for ${tool.name}`);
        continue;
      }

      const toolInput =
        tool.name === "export_session"
          ? {
              ...toolCall.input,
              transcript: this.getMessages()
            }
          : toolCall.input;

      const result = await this.toolRegistry.execute(
        tool.name,
        toolInput,
        this.executionContext
      );
      parts.push(`[${tool.name}] ${result.content}`);
    }

    return parts.filter(Boolean).join("\n\n");
  }

  getCostSummary(): string {
    return this.costTracker.formatSummary();
  }

  private async callModel(): Promise<{
    result: import("../types.js").ModelResponse;
    tokens?: string[];
  }> {
    const request = {
      messages: this.messages,
      tools: this.toolRegistry.list()
    };

    // Build prompt text for cost estimation
    const promptText = this.messages.map(m => m.content).join("\n");

    if (this.modelClient.respondStreaming) {
      const tokens: string[] = [];
      const gen = this.modelClient.respondStreaming(request);
      let next = await gen.next();
      while (!next.done) {
        tokens.push(next.value.text);
        next = await gen.next();
      }
      this.costTracker.estimateAndRecord({
        promptText,
        completionText: next.value.message
      });
      return { result: next.value, tokens };
    }

    const result = await this.modelClient.respond(request);
    this.costTracker.estimateAndRecord({
      promptText,
      completionText: result.message
    });
    return { result };
  }

  private async persist(): Promise<void> {
    await this.sessionStore.save(this.sessionId, this.messages);

    // L1 Auto Memory: extract insights from the latest turn
    if (this.memoryManager) {
      const recent = this.messages.slice(-10);
      const lastUser = recent.filter(m => m.role === "user").pop();
      const lastAssistant = recent.filter(m => m.role === "assistant").pop();
      const toolResults = recent
        .filter(m => m.role === "tool")
        .map(m => m.content);

      if (lastUser && lastAssistant) {
        await this.memoryManager.extractFromTurn(
          lastUser.content,
          lastAssistant.content,
          toolResults
        ).catch(() => {}); // Best-effort
      }
    }
  }

  /**
   * Called when the session ends. Triggers L2 session memory extraction.
   */
  async onSessionEnd(): Promise<void> {
    if (this.memoryManager) {
      await this.memoryManager.extractSessionMemory(
        this.sessionId,
        this.messages
      ).catch(() => {});
    }
  }

  private async ensureSystemMessage(forceReplace = false): Promise<{
    prompt: string;
    loadedFiles: string[];
  }> {
    const projectCtx = await loadProjectContext(this.executionContext.cwd);
    const systemParts = ["You are a terminal-first agent runtime scaffold."];
    if (projectCtx.prompt) {
      systemParts.push(projectCtx.prompt);
    }
    if (this.executionContext.systemPromptAddendum) {
      systemParts.push(this.executionContext.systemPromptAddendum);
    }
    if (this.memoryManager) {
      const memoryPrompt = this.memoryManager.buildMemoryPrompt();
      if (memoryPrompt) {
        systemParts.push(memoryPrompt);
      }
    }

    const systemMessage: ChatMessage = {
      role: "system",
      content: systemParts.join("\n\n"),
      timestamp: now()
    };

    if (this.messages.length === 0) {
      this.messages.push(systemMessage);
      return projectCtx;
    }

    if (this.messages[0]?.role === "system") {
      if (forceReplace) {
        this.messages[0] = systemMessage;
      }
      return projectCtx;
    }

    this.messages.unshift(systemMessage);
    return projectCtx;
  }
}
