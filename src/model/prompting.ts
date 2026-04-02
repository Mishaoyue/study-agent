import type { ChatMessage, ToolDefinition } from "../types.js";

function formatMessages(messages: ChatMessage[]): string {
  return messages
    .map(message => {
      const namePart = message.name ? ` name=${message.name}` : "";
      return `<message role="${message.role}"${namePart}>\n${message.content}\n</message>`;
    })
    .join("\n");
}

function formatTools(tools: ToolDefinition[]): string {
  return tools
    .map(
      tool =>
        `- ${tool.name}: ${tool.description}. Input must be a JSON object.`
    )
    .join("\n");
}

export function buildStructuredPrompt(input: {
  messages: ChatMessage[];
  tools: ToolDefinition[];
}): string {
  return [
    "You are a terminal-first coding agent.",
    "Decide whether to answer directly or call tools.",
    "Return valid JSON only.",
    'JSON schema: {"message": string, "toolCalls": Array<{"toolName": string, "input": object}>}',
    "If you already have enough tool output in the conversation, answer directly with no tool calls.",
    "If the user asks to read, write, inspect files, or run shell commands, prefer tools.",
    "Use file_edit to make precise edits to existing files (old_string/new_string replacement). Prefer file_edit over write_file for targeted changes.",
    "Use web_search to search the web for information and web_fetch to retrieve the content of a specific URL.",
    "Use glob_files to locate files by pattern and grep_text to search file contents.",
    "Use background_bash for long-running commands when the user implies watching, serving, or running in the background.",
    "Use tasks_list, task_get, and task_stop to manage background tasks.",
    "Use todo_write when the user asks for a plan, checklist, or todo list written to disk.",
    "Use task_decompose when the user wants a larger goal broken into structured implementation steps.",
    "Use tool_search when you need to discover which tool is best suited to a task.",
    "Use config to inspect or update local runtime settings when the user asks about configuration.",
    "Use export_session when the user asks to save or export the conversation.",
    "Use agent to spawn sub-agents for complex tasks. Set isolation='worktree' for git worktree isolation, run_in_background=true for async execution.",
    "Use delegate for simple focused subtasks that can be answered independently.",
    "Available tools:",
    formatTools(input.tools),
    "Conversation:",
    formatMessages(input.messages)
  ].join("\n\n");
}

export function parseStructuredResponse(content: string): {
  message: string;
  toolCalls: Array<{ toolName: string; input: Record<string, unknown> }>;
} {
  const parsed = JSON.parse(extractJsonObject(content)) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Model response was not an object.");
  }

  const message =
    "message" in parsed && typeof parsed.message === "string"
      ? parsed.message
      : "";

  const rawToolCalls =
    "toolCalls" in parsed && Array.isArray(parsed.toolCalls)
      ? parsed.toolCalls
      : [];

  const toolCalls = rawToolCalls
    .filter(item => item && typeof item === "object")
    .map(item => {
      const candidate = item as {
        toolName?: unknown;
        input?: unknown;
      };
      return {
        toolName:
          typeof candidate.toolName === "string" ? candidate.toolName : "",
        input:
          candidate.input && typeof candidate.input === "object"
            ? (candidate.input as Record<string, unknown>)
            : {}
      };
    })
    .filter(item => item.toolName.length > 0);

  return { message, toolCalls };
}

function extractJsonObject(content: string): string {
  const trimmed = content.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    return trimmed.slice(first, last + 1);
  }

  throw new Error("Could not extract JSON object from model response.");
}
