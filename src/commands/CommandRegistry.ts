export type CommandContext = {
  args: string;
  stdout: NodeJS.WriteStream;
  agent: {
    getSessionId(): string;
    getMessages(): import("../types.js").ChatMessage[];
    compact(): Promise<boolean>;
    refreshContext(): Promise<string[]>;
    switchSession(sessionId: string): Promise<string[]>;
  };
  sessionStore: import("../agent/SessionStore.js").SessionStore;
  taskManager: {
    list(): import("../types.js").TaskRecord[];
    get(id: string): import("../types.js").TaskRecord | undefined;
    stop(id: string): Promise<boolean>;
    readOutput(id: string): Promise<string>;
  };
  toolRegistry: import("../agent/ToolRegistry.js").ToolRegistry;
  executionContext: import("../types.js").ToolExecutionContext;
};

export type SlashCommand = {
  name: string;
  description: string;
  execute(context: CommandContext): Promise<void>;
};

export class CommandRegistry {
  private readonly commands = new Map<string, SlashCommand>();

  register(command: SlashCommand): void {
    this.commands.set(command.name, command);
  }

  get(name: string): SlashCommand | undefined {
    return this.commands.get(name);
  }

  list(): SlashCommand[] {
    return Array.from(this.commands.values());
  }

  suggest(prefix: string, limit = 8): SlashCommand[] {
    const normalized = prefix.replace(/^\//, "").trim().toLowerCase();
    const commands = this.list();
    if (!normalized) {
      return commands
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, limit);
    }

    const startsWith = commands.filter(command =>
      command.name.toLowerCase().startsWith(normalized)
    );
    if (startsWith.length > 0) {
      return startsWith
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, limit);
    }

    return commands
      .map(command => ({
        command,
        score: simpleDistance(normalized, command.name.toLowerCase())
      }))
      .sort((left, right) => left.score - right.score || left.command.name.localeCompare(right.command.name))
      .slice(0, limit)
      .map(item => item.command);
  }

  /**
   * Try to match and execute a slash command from a line of input.
   * Returns true if a command was matched and executed.
   */
  async tryExecute(line: string, context: CommandContext): Promise<boolean> {
    if (!line.startsWith("/")) return false;

    const spaceIndex = line.indexOf(" ");
    const name = spaceIndex > 0 ? line.slice(1, spaceIndex) : line.slice(1);
    const args = spaceIndex > 0 ? line.slice(spaceIndex + 1).trim() : "";

    const command = this.commands.get(name);
    if (!command) return false;

    await command.execute({ ...context, args });
    return true;
  }
}

function simpleDistance(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  if (left.length === 0 || right.length === 0) {
    return Math.max(left.length, right.length);
  }

  const dp: number[][] = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => 0)
  );

  for (let i = 0; i <= left.length; i += 1) {
    dp[i][0] = i;
  }
  for (let j = 0; j <= right.length; j += 1) {
    dp[0][j] = j;
  }

  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }

  return dp[left.length][right.length];
}
