import type { SlashCommand } from "./CommandRegistry.js";

export const sessionCommand: SlashCommand = {
  name: "session",
  description: "Show current session ID",
  async execute({ stdout, agent }) {
    stdout.write(`${agent.getSessionId()}\n`);
  }
};

export const historyCommand: SlashCommand = {
  name: "history",
  description: "Show the last 20 messages",
  async execute({ stdout, agent }) {
    const messages = agent.getMessages().slice(-20);
    for (const message of messages) {
      const prefix = message.name
        ? `${message.role}:${message.name}`
        : message.role;
      stdout.write(`[${prefix}] ${message.content}\n`);
    }
  }
};

export const sessionsCommand: SlashCommand = {
  name: "sessions",
  description: "List saved sessions",
  async execute({ stdout, sessionStore }) {
    const sessions = await sessionStore.listSessions();
    if (sessions.length === 0) {
      stdout.write("No saved sessions.\n");
      return;
    }

    for (const session of sessions.slice(0, 10)) {
      stdout.write(
        `${session.sessionId} | messages=${session.messageCount} | updated=${session.updatedAt}\n`
      );
    }
  }
};

export const tasksCommand: SlashCommand = {
  name: "tasks",
  description: "List background tasks",
  async execute({ stdout, taskManager }) {
    const tasks = taskManager.list();
    if (tasks.length === 0) {
      stdout.write("No tasks found.\n");
      return;
    }

    for (const task of tasks) {
      stdout.write(
        `${task.id} | ${task.status} | ${task.command} | started=${task.startedAt}\n`
      );
    }
  }
};

export const taskCommand: SlashCommand = {
  name: "task",
  description: "Show details of a background task: /task <id>",
  async execute({ args, stdout, taskManager }) {
    const id = args.trim();
    if (!id) {
      stdout.write("Usage: /task <id>\n");
      return;
    }

    const task = taskManager.get(id);
    if (!task) {
      stdout.write(`Task not found: ${id}\n`);
      return;
    }

    const output = await taskManager.readOutput(id);
    stdout.write(
      [
        `Task: ${task.id}`,
        `Status: ${task.status}`,
        `Command: ${task.command}`,
        "Output:",
        output.trim() || "(no output yet)"
      ].join("\n") + "\n"
    );
  }
};

export const stopTaskCommand: SlashCommand = {
  name: "stop-task",
  description: "Stop a background task: /stop-task <id>",
  async execute({ args, stdout, taskManager }) {
    const id = args.trim();
    if (!id) {
      stdout.write("Usage: /stop-task <id>\n");
      return;
    }

    const stopped = await taskManager.stop(id);
    stdout.write(
      stopped ? `Stopped task ${id}\n` : `Task not found: ${id}\n`
    );
  }
};

export const exportCommand: SlashCommand = {
  name: "export",
  description: "Export session transcript: /export <path>",
  async execute({ args, stdout, agent, toolRegistry, executionContext }) {
    const exportPath = args.trim();
    if (!exportPath) {
      stdout.write("Usage: /export <path>\n");
      return;
    }

    const result = await toolRegistry.execute(
      "export_session",
      { path: exportPath, transcript: agent.getMessages() },
      executionContext
    );
    stdout.write(`${result.content}\n`);
  }
};

export const helpCommand: SlashCommand = {
  name: "help",
  description: "Show available commands",
  async execute({ stdout }) {
    stdout.write("Available commands:\n");
    stdout.write("  /session       - Show current session ID\n");
    stdout.write("  /history       - Show the last 20 messages\n");
    stdout.write("  /sessions      - List saved sessions\n");
    stdout.write("  /tasks         - List background tasks\n");
    stdout.write("  /task <id>     - Show task details\n");
    stdout.write("  /stop-task <id>- Stop a background task\n");
    stdout.write("  /export <path> - Export session transcript\n");
    stdout.write("  /compact       - Manually compress context\n");
    stdout.write("  /agents        - List available agent profiles\n");
    stdout.write("  /provider      - Show or update provider settings\n");
    stdout.write("  /permissions   - Show or update permission policy\n");
    stdout.write("  /hooks-control - Manage hook loading\n");
    stdout.write("  /doctor        - Run runtime diagnostics\n");
    stdout.write("  /resume        - List or switch sessions\n");
    stdout.write("  /logs          - Show runtime log location\n");
    stdout.write("  /worktree      - Inspect git worktree state\n");
    stdout.write("  /env           - Show environment details\n");
    stdout.write("  /version       - Show standalone project version\n");
    stdout.write("  /summary       - Summarize the current conversation\n");
    stdout.write("  /persist       - Persist a runtime snapshot\n");
    stdout.write("  /snapshots     - List or inspect saved snapshots\n");
    stdout.write("  /session-info  - Inspect a saved session transcript\n");
    stdout.write("  /session-search- Search across saved sessions\n");
    stdout.write("  /replay        - Clone a session or replay from it\n");
    stdout.write("  /plan-mode     - Show or toggle plan mode\n");
    stdout.write("  /tool-search   - Search the registered tool catalog\n");
    stdout.write("  /decompose     - Write a structured task plan\n");
    stdout.write("  /settings      - Show or update local settings\n");
    stdout.write("  /output-style  - List or select an output style\n");
    stdout.write("  /assistant     - Show assistant session status\n");
    stdout.write("  /bridge        - Export or inspect a session bridge snapshot\n");
    stdout.write("  /services      - Show runtime services summary\n");
    stdout.write("  /skills-search - Search loaded skills\n");
    stdout.write("  /team          - Show or create team status\n");
    stdout.write("  /team-add-task - Create a team task\n");
    stdout.write("  /coordinator   - Coordinator planning and assignment\n");
    stdout.write("  /proactive     - Scan for pending proactive work\n");
    stdout.write("  /task-runs     - Inspect recorded local task runs\n");
    stdout.write("  /task-run      - Run a one-off local task\n");
    stdout.write("  /cost          - Show token usage and estimated cost\n");
    stdout.write("  /help          - Show this help\n");
    stdout.write("  exit / quit    - Exit the REPL\n");
  }
};

export const costCommand: SlashCommand = {
  name: "cost",
  description: "Show token usage and estimated cost",
  async execute({ stdout, agent }) {
    const agentAny = agent as { getCostSummary?: () => string };
    if (agentAny.getCostSummary) {
      stdout.write(`${agentAny.getCostSummary()}\n`);
    } else {
      stdout.write("Cost tracking not available.\n");
    }
  }
};

export const hooksCommand: SlashCommand = {
  name: "hooks",
  description: "List registered hooks",
  async execute({ stdout }) {
    // This is a placeholder — the actual list is populated in cli.ts
    stdout.write("Use /hooks in the CLI to see registered hooks.\n");
  }
};

export const compactCommand: SlashCommand = {
  name: "compact",
  description: "Manually trigger context compression",
  async execute({ stdout, agent }) {
    const changed = await agent.compact();
    stdout.write(
      changed
        ? "Context compressed.\n"
        : "Context is already compact enough.\n"
    );
  }
};

export function registerBuiltinCommands(
  registry: import("./CommandRegistry.js").CommandRegistry
): void {
  registry.register(sessionCommand);
  registry.register(historyCommand);
  registry.register(sessionsCommand);
  registry.register(tasksCommand);
  registry.register(taskCommand);
  registry.register(stopTaskCommand);
  registry.register(exportCommand);
  registry.register(costCommand);
  registry.register(hooksCommand);
  registry.register(helpCommand);
  registry.register(compactCommand);
}
