import type { ModelClient } from "./ModelClient.js";
import type { ChatMessage, ModelRequest, ModelResponse, ToolCall, ToolDefinition } from "../types.js";

function getLastUserMessage(messages: ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user") {
      return message.content.trim();
    }
  }
  return "";
}

function buildHelp(tools: ToolDefinition[]): string {
  const toolLines = tools.map(tool => `- ${tool.name}: ${tool.description}`).join("\n");
  return [
    "I am running with a local heuristic model, so I only support a small set of natural-language patterns right now.",
    "Try one of these:",
    "- help",
    "- list files in this repo",
    "- show <path>",
    "- find files matching <glob>",
    "- search <pattern>",
    "- run <shell command>",
    "- write <path> <content>",
    "- summarize <path>",
    "- explain scripts in <path>",
    "- export session to <path>",
    "Available tools:",
    toolLines
  ].join("\n");
}

function getLatestToolMessage(messages: ChatMessage[]): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "tool") {
      return message;
    }
  }
  return undefined;
}

function summarizeTextContent(content: string): string {
  const normalized = content.trim();
  if (!normalized) {
    return "The tool returned empty content.";
  }

  try {
    const parsed = JSON.parse(normalized) as unknown;
    if (parsed && typeof parsed === "object") {
      const keys = Object.keys(parsed as Record<string, unknown>);
      const lines: string[] = [`This file is JSON with top-level keys: ${keys.join(", ")}.`];

      if ("name" in (parsed as Record<string, unknown>)) {
        lines.push(`name: ${String((parsed as Record<string, unknown>).name)}`);
      }

      if ("version" in (parsed as Record<string, unknown>)) {
        lines.push(`version: ${String((parsed as Record<string, unknown>).version)}`);
      }

      const scripts = (parsed as Record<string, unknown>).scripts;
      if (scripts && typeof scripts === "object") {
        const scriptNames = Object.keys(scripts as Record<string, unknown>);
        lines.push(`scripts: ${scriptNames.join(", ") || "(none)"}`);
      }

      return lines.join("\n");
    }
  } catch {
    // Non-JSON content is handled below.
  }

  const lines = normalized
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);
  const preview = lines.slice(0, 8).join("\n");
  return `Text preview:\n${preview}`;
}

function explainScripts(content: string): string {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const scripts = parsed.scripts;
    if (!scripts || typeof scripts !== "object") {
      return "This JSON file does not define a scripts object.";
    }

    const entries = Object.entries(scripts as Record<string, unknown>);
    if (entries.length === 0) {
      return "The scripts object is empty.";
    }

    return entries
      .map(([name, value]) => `- ${name}: ${String(value)}`)
      .join("\n");
  } catch {
    return "I could not parse the file as package-style JSON, so I cannot explain scripts reliably.";
  }
}

function getLastUserIntent(messages: ChatMessage[]): "summarize" | "explain_scripts" | "general" {
  const prompt = getLastUserMessage(messages).toLowerCase();
  if (prompt.startsWith("summarize ")) {
    return "summarize";
  }
  if (prompt.includes("explain scripts")) {
    return "explain_scripts";
  }
  return "general";
}

function parseToolCall(prompt: string): ToolCall[] {
  const lower = prompt.toLowerCase();

  if (lower === "help") {
    return [];
  }

  if (lower.startsWith("run ")) {
    return [{ toolName: "bash", input: { command: prompt.slice(4).trim() } }];
  }

  if (lower.startsWith("background ")) {
    return [
      {
        toolName: "background_bash",
        input: { command: prompt.slice("background ".length).trim() }
      }
    ];
  }

  if (lower.includes("list files")) {
    return [{ toolName: "bash", input: { command: "find . -type f -not -path './.git/*' -not -path './node_modules/*' -not -path './dist/*' | head -200" } }];
  }

  if (lower.startsWith("find files matching ")) {
    return [
      {
        toolName: "glob_files",
        input: { pattern: prompt.slice("find files matching ".length).trim() }
      }
    ];
  }

  if (lower.startsWith("search ")) {
    return [
      {
        toolName: "grep_text",
        input: { pattern: prompt.slice("search ".length).trim() }
      }
    ];
  }

  if (lower === "tasks" || lower === "list tasks") {
    return [{ toolName: "tasks_list", input: {} }];
  }

  if (lower.startsWith("task ")) {
    return [{ toolName: "task_get", input: { id: prompt.slice(5).trim() } }];
  }

  if (lower.startsWith("stop task ")) {
    return [{ toolName: "task_stop", input: { id: prompt.slice(10).trim() } }];
  }

  if (lower.startsWith("show ")) {
    return [{ toolName: "read_file", input: { path: prompt.slice(5).trim() } }];
  }

  if (lower.startsWith("read ")) {
    return [{ toolName: "read_file", input: { path: prompt.slice(5).trim() } }];
  }

  if (lower.startsWith("summarize ")) {
    const rawPath = prompt.slice("summarize ".length).trim();
    const normalizedPath = rawPath.replace(/\s+and explain.*$/i, "").trim();
    return [{ toolName: "read_file", input: { path: normalizedPath } }];
  }

  if (lower.startsWith("explain scripts in ")) {
    return [
      {
        toolName: "read_file",
        input: { path: prompt.slice("explain scripts in ".length).trim() }
      }
    ];
  }

  if (lower.startsWith("fetch ")) {
    return [
      { toolName: "web_fetch", input: { url: prompt.slice(6).trim() } }
    ];
  }

  if (lower.startsWith("search web ") || lower.startsWith("web search ")) {
    const query = lower.startsWith("search web ")
      ? prompt.slice(11).trim()
      : prompt.slice(11).trim();
    return [{ toolName: "web_search", input: { query } }];
  }

  if (lower.startsWith("edit ")) {
    // edit <path> old>>>new  or  edit <path> old>>>new all
    const rest = prompt.slice(5).trim();
    const pathEnd = rest.indexOf(" ");
    if (pathEnd > 0) {
      const path = rest.slice(0, pathEnd);
      const remainder = rest.slice(pathEnd + 1);
      const sepIndex = remainder.indexOf(">>>");
      if (sepIndex >= 0) {
        const oldString = remainder.slice(0, sepIndex);
        let newString = remainder.slice(sepIndex + 3);
        let replaceAll = false;
        if (newString.endsWith(" all")) {
          replaceAll = true;
          newString = newString.slice(0, -4);
        }
        return [
          {
            toolName: "file_edit",
            input: { file_path: path, old_string: oldString, new_string: newString, replace_all: replaceAll }
          }
        ];
      }
    }
  }

  if (lower.startsWith("write ")) {
    const rest = prompt.slice(6).trim();
    const firstSpace = rest.indexOf(" ");
    if (firstSpace > 0) {
      return [
        {
          toolName: "write_file",
          input: {
            path: rest.slice(0, firstSpace),
            content: rest.slice(firstSpace + 1)
          }
        }
      ];
    }
  }

  if (lower.startsWith("plan ")) {
    const items = prompt
      .slice(5)
      .split(";")
      .map(item => item.trim())
      .filter(Boolean);
    if (items.length > 0) {
      return [{ toolName: "todo_write", input: { items } }];
    }
  }

  if (lower.startsWith("decompose ")) {
    return [
      {
        toolName: "task_decompose",
        input: { goal: prompt.slice("decompose ".length).trim() }
      }
    ];
  }

  if (lower.startsWith("tools") || lower.startsWith("tool search ")) {
    return [
      {
        toolName: "tool_search",
        input: {
          query: lower.startsWith("tool search ")
            ? prompt.slice("tool search ".length).trim()
            : ""
        }
      }
    ];
  }

  if (lower.startsWith("config get ")) {
    return [
      {
        toolName: "config",
        input: {
          action: "get",
          key: prompt.slice("config get ".length).trim()
        }
      }
    ];
  }

  if (lower.startsWith("delegate ")) {
    return [
      {
        toolName: "delegate",
        input: { prompt: prompt.slice("delegate ".length).trim() }
      }
    ];
  }

  if (lower.startsWith("export session to ")) {
    return [
      {
        toolName: "export_session",
        input: { path: prompt.slice("export session to ".length).trim() }
      }
    ];
  }

  return [];
}

export class HeuristicModelClient implements ModelClient {
  async respond(input: ModelRequest): Promise<ModelResponse> {
    const prompt = getLastUserMessage(input.messages);
    const toolCalls = parseToolCall(prompt);

    if (input.messages[input.messages.length - 1]?.role === "tool") {
      const latestTool = getLatestToolMessage(input.messages);
      const latestToolMessages = input.messages
        .filter(message => message.role === "tool")
        .slice(-3)
        .map(message => {
          const name = message.name ?? "tool";
          return `[${name}] ${message.content}`;
        })
        .join("\n\n");

      if (latestTool?.name === "read_file") {
        const intent = getLastUserIntent(input.messages);
        if (intent === "summarize") {
          return {
            message: summarizeTextContent(latestTool.content),
            toolCalls: []
          };
        }

        if (intent === "explain_scripts") {
          return {
            message: explainScripts(latestTool.content),
            toolCalls: []
          };
        }
      }

      return {
        message: `Here is the latest tool output:\n${latestToolMessages}\n\nI am done with this step unless the user wants a follow-up action.`,
        toolCalls: []
      };
    }

    if (prompt.toLowerCase() === "help") {
      return {
        message: buildHelp(input.tools),
        toolCalls: []
      };
    }

    if (toolCalls.length > 0) {
      return {
        message: `I will use ${toolCalls.map(call => call.toolName).join(", ")} to help with that.`,
        toolCalls
      };
    }

    return {
      message: [
        "I understood your message, but the local heuristic model does not know how to act on it yet.",
        "Type `help` to see supported patterns."
      ].join("\n"),
      toolCalls: []
    };
  }
}
