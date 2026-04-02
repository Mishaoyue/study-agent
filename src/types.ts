export type Role = "system" | "user" | "assistant" | "tool";

export type ChatMessage = {
  role: Role;
  content: string;
  timestamp: string;
  name?: string;
};

export type ToolCall = {
  toolName: string;
  input: Record<string, unknown>;
};

export type AgentEvent =
  | { type: "message"; message: ChatMessage }
  | { type: "status"; message: string }
  | { type: "token"; text: string };

export type ModelResponse = {
  message: string;
  toolCalls: ToolCall[];
};

export type ToolResult = {
  ok: boolean;
  content: string;
};

export type TaskStatus = "running" | "completed" | "failed" | "stopped";

export type TaskRecord = {
  id: string;
  command: string;
  status: TaskStatus;
  outputPath: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number;
};

export type TaskStartOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
};

export type DelegateOptions = {
  cwd?: string;
  profile?: string;
};

export type ToolExecutionContext = {
  cwd: string;
  systemPromptAddendum?: string;
  getTranscript?(): ChatMessage[];
  taskManager: {
    start(command: string, options?: TaskStartOptions): Promise<TaskRecord>;
    list(): TaskRecord[];
    get(id: string): TaskRecord | undefined;
    stop(id: string): Promise<boolean>;
    readOutput(id: string): Promise<string>;
  };
  delegate?(prompt: string, options?: DelegateOptions): Promise<string>;
};

export type ToolDefinition = {
  name: string;
  description: string;
  requiresApproval?: boolean;
  inputSchema?: {
    required?: string[];
  };
  execute(
    input: Record<string, unknown>,
    context: ToolExecutionContext
  ): Promise<ToolResult>;
};

export type ModelRequest = {
  messages: ChatMessage[];
  tools: ToolDefinition[];
};
