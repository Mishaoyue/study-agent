import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { resolve, join } from "node:path";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { AgentProfileLoader, type AgentProfile } from "./agents/AgentProfileLoader.js";
import { Agent } from "./agent/Agent.js";
import { AssistantSession } from "./assistant/AssistantSession.js";
import { PermissionGate } from "./agent/PermissionGate.js";
import { SessionStore } from "./agent/SessionStore.js";
import { TaskManager } from "./agent/TaskManager.js";
import { ToolRegistry } from "./agent/ToolRegistry.js";
import { SessionBridge } from "./bridge/SessionBridge.js";
import { HookRegistry } from "./hooks/HookRegistry.js";
import { CommandRegistry } from "./commands/CommandRegistry.js";
import { registerBuiltinCommands } from "./commands/builtins.js";
import { createMcpCommands } from "./commands/mcpCommands.js";
import { McpManager } from "./mcp/McpManager.js";
import { MemoryManager } from "./memory/MemoryManager.js";
import { ExperienceManager } from "./experience/ExperienceManager.js";
import { Coordinator } from "./coordinator/Coordinator.js";
import { OutputStyleLoader, type OutputStyle } from "./outputStyles/OutputStyleLoader.js";
import { ProactiveScheduler } from "./proactive/ProactiveScheduler.js";
import { RuntimeServices as RuntimeServiceSummary } from "./services/RuntimeServices.js";
import { ProviderConfigService } from "./services/api/ProviderConfigService.js";
import { HookControlService } from "./services/governance/HookControlService.js";
import { PermissionPolicyService } from "./services/governance/PermissionPolicyService.js";
import { DoctorService } from "./services/diagnostics/DoctorService.js";
import { RuntimeLogger } from "./services/logging/RuntimeLogger.js";
import { ConcurrentSessionService } from "./services/session/ConcurrentSessionService.js";
import { SessionRecoveryService } from "./services/session/SessionRecoveryService.js";
import { SkillLoader } from "./skills/SkillLoader.js";
import { SkillCatalog } from "./skills/SkillCatalog.js";
import type { LoadedSkill } from "./skills/SkillLoader.js";
import { FeatureFlags } from "./flags/FeatureFlags.js";
import { SettingsStore } from "./settings/SettingsStore.js";
import { TeamManager } from "./team/TeamManager.js";
import { createTeamCommands } from "./commands/teamCommands.js";
import { QueryEngine } from "./query/QueryEngine.js";
import { sendMessageTool } from "./tools/sendMessageTool.js";
import { createModelClient } from "./model/createModelClient.js";
import { backgroundBashTool } from "./tools/backgroundBashTool.js";
import { agentTool } from "./tools/agentTool.js";
import { bashTool } from "./tools/bashTool.js";
import { delegateTool } from "./tools/delegateTool.js";
import { exportSessionTool } from "./tools/exportSessionTool.js";
import { fileEditTool } from "./tools/fileEditTool.js";
import { globFilesTool } from "./tools/globFilesTool.js";
import { grepTextTool } from "./tools/grepTextTool.js";
import { notebookEditTool } from "./tools/notebookEditTool.js";
import { readFileTool } from "./tools/readFileTool.js";
import { taskGetTool } from "./tools/taskGetTool.js";
import { taskStopTool } from "./tools/taskStopTool.js";
import { tasksListTool } from "./tools/tasksListTool.js";
import { taskDecomposeTool } from "./tools/taskDecomposeTool.js";
import { toolSearchTool } from "./tools/toolSearchTool.js";
import { todoWriteTool } from "./tools/todoWriteTool.js";
import { configTool } from "./tools/configTool.js";
import { webFetchTool } from "./tools/webFetchTool.js";
import { webSearchTool } from "./tools/webSearchTool.js";
import { writeFileTool } from "./tools/writeFileTool.js";
import { LocalAgentTask } from "./tasks/LocalAgentTask.js";
import { TaskFramework } from "./tasks/TaskFramework.js";
import { ToolDiscoveryService } from "./services/tools/ToolDiscoveryService.js";
import { FilePersistenceService } from "./utils/filePersistence.js";
import { formatMessageSummary } from "./utils/messageSummary.js";
import { collectReleaseInfo, formatReleaseInfo } from "./utils/releaseInfo.js";
import { collectShellInfo, formatShellInfo } from "./utils/shellInfo.js";
import { getGitRoot, listWorktrees } from "./utils/worktree.js";
import type { AgentEvent, ChatMessage, DelegateOptions, ToolExecutionContext } from "./types.js";
import { bold, cyan, dim, green, gray, red, yellow } from "./ui/ansi.js";
import { renderMarkdown } from "./ui/markdown.js";
import { Spinner } from "./ui/spinner.js";

type CliArgs = {
  sessionId?: string;
  resumeLatest: boolean;
  cwd?: string;
  prompt?: string;
  promptFile?: string;
  agentProfile?: string;
};

type RuntimeServices = {
  taskManager: TaskManager;
  sessionStore: SessionStore;
  hookRegistry: HookRegistry;
  memoryManager: MemoryManager;
  toolRegistry: ToolRegistry;
  commandRegistry: CommandRegistry;
  mcpManager: McpManager;
  loadedSkills: LoadedSkill[];
  loadedProfiles: AgentProfile[];
  loadedOutputStyles: OutputStyle[];
  loadedContextFiles: string[];
  runtimeAgent: Agent;
  executionContext: ToolExecutionContext;
};

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function stripAnsi(text: string): string {
  return text.replace(/\x1B\[[0-9;]*m/g, "");
}

function padEndVisible(text: string, width: number): string {
  const visible = stripAnsi(text).length;
  return `${text}${" ".repeat(Math.max(0, width - visible))}`;
}

function centerLine(text: string): string {
  if (!process.stdout.isTTY) {
    return text;
  }
  const columns = process.stdout.columns ?? 80;
  const visibleWidth = stripAnsi(text).length;
  const padding = Math.max(0, Math.floor((columns - visibleWidth) / 2));
  return `${" ".repeat(padding)}${text}`;
}

function formatMessage(message: ChatMessage): string {
  const prefix = message.name ? `${message.role}:${message.name}` : message.role;
  switch (message.role) {
    case "assistant":
      return message.content
        .split("\n")
        .map((line, index) =>
          index === 0
            ? `${cyan("•")} ${renderMarkdown(line)}`
            : `  ${renderMarkdown(line)}`
        )
        .join("\n");
    case "tool":
      return `${gray(`[tool:${message.name ?? "?"}]`)} ${dim(message.content)}`;
    case "system":
      return `${yellow("[system]")} ${message.content}`;
    case "user":
      return message.content
        .split("\n")
        .map((line, index) =>
          index === 0
            ? `${green("›")} ${line}`
            : `  ${line}`
        )
        .join("\n");
    default:
      return `[${prefix}] ${message.content}`;
  }
}

function classifyModelFailure(message: string): "timeout" | "quota" | "generic" | null {
  const normalized = message.toLowerCase();
  if (!normalized.includes("model error:")) {
    return null;
  }
  if (
    normalized.includes("timeout") ||
    normalized.includes("timed out") ||
    normalized.includes("etimedout") ||
    normalized.includes("deadline") ||
    normalized.includes("408")
  ) {
    return "timeout";
  }
  if (
    normalized.includes("insufficient_quota") ||
    normalized.includes("quota") ||
    normalized.includes("balance") ||
    normalized.includes("billing") ||
    normalized.includes("credit") ||
    normalized.includes("payment") ||
    normalized.includes("402")
  ) {
    return "quota";
  }
  return "generic";
}

function resolveSpinnerForMessage(
  spinner: Spinner | null,
  message: ChatMessage
): Spinner | null {
  if (!spinner) {
    return null;
  }
  if (message.role === "assistant") {
    const failure = classifyModelFailure(message.content);
    if (failure === "timeout") {
      spinner.timeout("thinking timed out");
      return null;
    }
    if (failure === "quota") {
      spinner.panic("out of credits or quota");
      return null;
    }
  }
  spinner.stop();
  return null;
}

function formatEvent(event: AgentEvent): string | null {
  if (event.type === "status") {
    return `${yellow("⟳")} ${dim(event.message)}`;
  }

  if (event.type === "token") {
    return null;
  }

  return formatMessage(event.message);
}

function getArgValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function parseCliArgs(argv: string[]): CliArgs {
  return {
    sessionId: getArgValue(argv, "--session") ?? getArgValue(argv, "--resume"),
    resumeLatest: argv.includes("--resume-latest"),
    cwd: getArgValue(argv, "--cwd"),
    prompt: getArgValue(argv, "--prompt"),
    promptFile: getArgValue(argv, "--prompt-file"),
    agentProfile: getArgValue(argv, "--agent-profile")
  };
}

async function getPromptInput(args: CliArgs): Promise<string | null> {
  if (args.prompt) {
    return args.prompt;
  }
  if (args.promptFile) {
    return readFile(resolve(args.promptFile), "utf8");
  }
  return null;
}

async function streamAgentResponse(input: {
  agent: Agent;
  prompt: string;
  out: NodeJS.WriteStream;
  useSpinner: boolean;
}): Promise<void> {
  let inStream = false;
  let sawStreamTokens = false;
  let streamBuffer = "";
  let spinner: Spinner | null = null;

  for await (const event of input.agent.handleUserInputStream(input.prompt)) {
    if (event.type === "token") {
      if (spinner) {
        spinner.stop();
        spinner = null;
      }
      inStream = true;
      sawStreamTokens = true;
      streamBuffer += event.text;
      continue;
    }

    if (inStream && streamBuffer) {
      input.out.write(
        `${formatMessage({
          role: "assistant",
          content: streamBuffer,
          timestamp: new Date().toISOString()
        })}\n`
      );
      streamBuffer = "";
      inStream = false;
    }

    if (event.type === "status") {
      if (input.useSpinner) {
        if (spinner) {
          spinner.stop();
        }
        spinner = new Spinner(event.message).start();
      } else {
        input.out.write(`${formatEvent(event)}\n`);
      }
      continue;
    }

    spinner = resolveSpinnerForMessage(spinner, event.message);

    if (event.message.role === "user") {
      continue;
    }

    if (event.message.role === "assistant" && sawStreamTokens) {
      sawStreamTokens = false;
      continue;
    }

    const rendered = formatEvent(event);
    if (rendered) {
      input.out.write(`${rendered}\n`);
    }
  }

  if (spinner) {
    spinner.stop();
  }
  if (inStream && streamBuffer) {
    input.out.write(
      `${formatMessage({
        role: "assistant",
        content: streamBuffer,
        timestamp: new Date().toISOString()
      })}\n`
    );
  }
}

function renderDelegatedMessages(messages: ChatMessage[]): string {
  return messages
    .filter(message => message.role !== "user")
    .map(message => {
      if (message.role === "assistant") {
        return message.content;
      }
      if (message.role === "tool") {
        return `[${message.name ?? "tool"}] ${message.content}`;
      }
      return message.content;
    })
    .filter(Boolean)
    .join("\n\n");
}

function findProfile(
  profiles: AgentProfile[],
  name?: string
): AgentProfile | undefined {
  if (!name) {
    return undefined;
  }
  return profiles.find(profile => profile.name === name);
}

function findOutputStyle(
  styles: OutputStyle[],
  name?: string
): OutputStyle | undefined {
  if (!name) {
    return undefined;
  }
  return styles.find(style => style.name === name);
}

function buildSystemAddendum(input: {
  profile?: AgentProfile;
  outputStyle?: OutputStyle;
}): string | undefined {
  const sections: string[] = [];

  if (input.profile) {
    sections.push(
      [
        `# Agent Profile: ${input.profile.name}`,
        input.profile.description,
        input.profile.systemPrompt ?? ""
      ]
        .filter(Boolean)
        .join("\n\n")
    );
  }

  if (input.outputStyle) {
    sections.push(
      [
        `# Output Style: ${input.outputStyle.name}`,
        input.outputStyle.prompt
      ].join("\n\n")
    );
  }

  return sections.length > 0 ? sections.join("\n\n") : undefined;
}

function renderWelcomeScreen(input: {
  sessionId: string;
  loadedContextFiles: string[];
  loadedSkills: LoadedSkill[];
  loadedProfiles: AgentProfile[];
  loadedOutputStyles: OutputStyle[];
  activeProfile?: AgentProfile;
  activeOutputStyle?: OutputStyle;
  activeTeamName?: string;
  activeAgentName: string;
}): string {
  const banner = [
    "╔══════════════════════════════════════╗",
    "║           WELCOME AI WORLD          ║",
    "╚══════════════════════════════════════╝"
  ].map(line => centerLine(cyan(bold(line))));

  const lines: string[] = [
    ...banner,
    centerLine(green("welcome ai world")),
    "",
    `${dim("session:")} ${input.sessionId}`
  ];

  if (input.loadedContextFiles.length > 0) {
    lines.push(`${dim("loaded:")} ${input.loadedContextFiles.join(", ")}`);
  }
  if (input.loadedSkills.length > 0) {
    lines.push(`${dim("skills:")} ${input.loadedSkills.map(skill => skill.name).join(", ")}`);
  }
  if (input.loadedProfiles.length > 0) {
    lines.push(`${dim("agent-profiles:")} ${input.loadedProfiles.map(profile => profile.name).join(", ")}`);
  }
  if (input.loadedOutputStyles.length > 0) {
    lines.push(`${dim("output-styles:")} ${input.loadedOutputStyles.map(style => style.name).join(", ")}`);
  }
  if (input.activeProfile) {
    lines.push(`${dim("active-profile:")} ${input.activeProfile.name}`);
  }
  if (input.activeOutputStyle) {
    lines.push(`${dim("active-output-style:")} ${input.activeOutputStyle.name}`);
  }
  if (input.activeTeamName) {
    lines.push(`${dim("team:")} ${input.activeTeamName} (${input.activeAgentName})`);
  }

  lines.push("");
  lines.push(`${dim("type /help or exit")}`);
  return `${lines.join("\n")}\n`;
}

function renderInputPrompt(): string {
  return [
    green("┌─ user"),
    green("└─ ") 
  ].join("\n");
}

function renderFullTranscript(messages: ChatMessage[]): string {
  const visibleMessages = messages
    .filter((message, index) => !(index === 0 && message.role === "system"));

  if (visibleMessages.length === 0) {
    return `${dim("recent conversation:")} ${dim("no prior user/assistant/tool messages in this session")}\n`;
  }

  return [
    dim("recent conversation:"),
    ...visibleMessages.map(message => formatMessage(message)),
    ""
  ].join("\n");
}

function formatCommandSuggestions(
  commands: import("./commands/CommandRegistry.js").SlashCommand[],
  title: string
): string {
  if (commands.length === 0) {
    return `${title}\n  (no matching commands)`;
  }
  return [
    title,
    ...commands.map(command => `  /${command.name} - ${command.description}`)
  ].join("\n");
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = parseCliArgs(argv);
  const runtimeCwd = resolve(args.cwd ?? process.cwd());
  const rootDir = join(runtimeCwd, ".clean-agent");
  const settingsStore = new SettingsStore(rootDir);
  await settingsStore.init();
  const sessionStore = new SessionStore(join(rootDir, "sessions"));
  let sessionId =
    args.sessionId ?? process.env.CLEAN_AGENT_SESSION_ID ?? randomUUID();

  if (!args.sessionId && !process.env.CLEAN_AGENT_SESSION_ID && args.resumeLatest) {
    const latest = (await sessionStore.listSessions())[0];
    if (latest) {
      sessionId = latest.sessionId;
    }
  }

  const runtimeLogger = new RuntimeLogger(rootDir);
  const sessionLock = new ConcurrentSessionService(join(rootDir, "session-locks"), sessionId);
  const filePersistenceService = new FilePersistenceService(rootDir);
  const lock = await sessionLock.claim();
  await runtimeLogger.log({
    type: "session_start",
    message: lock.detail,
    data: { sessionId, lockAcquired: lock.ok }
  });

  const toolRegistry = new ToolRegistry();
  toolRegistry.register(agentTool);
  toolRegistry.register(bashTool);
  toolRegistry.register(backgroundBashTool);
  toolRegistry.register(delegateTool);
  toolRegistry.register(fileEditTool);
  toolRegistry.register(globFilesTool);
  toolRegistry.register(notebookEditTool);
  toolRegistry.register(grepTextTool);
  toolRegistry.register(exportSessionTool);
  toolRegistry.register(readFileTool);
  toolRegistry.register(writeFileTool);
  toolRegistry.register(tasksListTool);
  toolRegistry.register(taskGetTool);
  toolRegistry.register(taskStopTool);
  toolRegistry.register(taskDecomposeTool);
  toolRegistry.register(toolSearchTool);
  toolRegistry.register(todoWriteTool);
  toolRegistry.register(configTool);
  toolRegistry.register(sendMessageTool);
  toolRegistry.register(webFetchTool);
  toolRegistry.register(webSearchTool);

  // --- Feature Flags ---
  const featureFlags = new FeatureFlags({ configDir: rootDir });
  await featureFlags.init();

  const taskManager = new TaskManager(join(rootDir, "tasks"));
  await taskManager.init();

  const memoryManager = new MemoryManager(join(rootDir, "memory"));
  await memoryManager.init();

  const experienceManager = new ExperienceManager(join(rootDir, "experience"));
  await experienceManager.init();

  const hookRegistry = new HookRegistry();
  try {
    const settingsPath = join(rootDir, "settings.json");
    const settingsContent = await readFile(settingsPath, "utf8");
    const settings = JSON.parse(settingsContent) as Record<string, unknown>;
    const hooksEnabled = settingsStore.get("hooksEnabled") !== false;
    const hookCount = hooksEnabled ? hookRegistry.loadFromSettings(settings) : 0;
    if (hookCount > 0 && !args.prompt && !args.promptFile) {
      stdout.write(`hooks: loaded ${hookCount} hook(s) from settings.json\n`);
    }
  } catch {
    // optional settings file
  }

  const skillLoader = new SkillLoader();
  const loadedSkills = await skillLoader.loadFromDirectory(join(rootDir, "skills"));
  for (const skill of loadedSkills) {
    for (const tool of skill.tools) {
      toolRegistry.register(tool);
    }
  }

  const profileLoader = new AgentProfileLoader();
  const loadedProfiles = await profileLoader.loadFromDirectory(join(rootDir, "agents"));
  let activeProfile = findProfile(
    loadedProfiles,
    args.agentProfile ?? settingsStore.get("defaultAgentProfile")
  );

  const outputStyleLoader = new OutputStyleLoader();
  const loadedOutputStyles = await outputStyleLoader.loadFromDirectory(
    join(rootDir, "output-styles")
  );
  let activeOutputStyle = findOutputStyle(
    loadedOutputStyles,
    settingsStore.get("outputStyle")
  );

  const mcpManager = new McpManager(toolRegistry);

  // --- Team ---
  let teamManager: TeamManager | null = null;
  let activeTeamName =
    process.env.CLEAN_AGENT_TEAM ?? settingsStore.get("teamName");
  const defaultTeamRole =
    process.env.CLEAN_AGENT_ROLE === "worker" || settingsStore.get("teamRole") === "worker"
      ? "worker" as const
      : "coordinator" as const;
  let activeAgentName =
    process.env.CLEAN_AGENT_NAME ??
    settingsStore.get("teamAgentName") ??
    (defaultTeamRole === "coordinator"
      ? "coordinator"
      : `worker-${randomUUID().slice(0, 4)}`);
  let syncTeamContext = () => {};

  const ensureTeam = async (name: string): Promise<TeamManager> => {
    if (!teamManager || activeTeamName !== name) {
      teamManager = new TeamManager(rootDir, name);
      await teamManager.init();
      activeTeamName = name;
      await settingsStore.set("teamName", name);
      syncTeamContext();
    }
    return teamManager;
  };

  const registerTeamMember = async (
    name: string,
    role: "coordinator" | "worker"
  ): Promise<void> => {
    const teamName = activeTeamName ?? "default-team";
    const tm = await ensureTeam(teamName);
    if (!tm.getMember(name)) {
      tm.registerMember(name, role);
    }
    if (role === "coordinator" && !settingsStore.get("teamAgentName")) {
      activeAgentName = name;
      await settingsStore.merge({
        teamAgentName: name,
        teamRole: role
      });
    }
    syncTeamContext();
  };

  if (activeTeamName) {
    await ensureTeam(activeTeamName);
    await registerTeamMember(activeAgentName, defaultTeamRole);
  }

  const commandRegistry = new CommandRegistry();
  registerBuiltinCommands(commandRegistry);
  for (const cmd of createMcpCommands(mcpManager)) {
    commandRegistry.register(cmd);
  }
  for (const skill of loadedSkills) {
    for (const cmd of skill.commands) {
      commandRegistry.register(cmd);
    }
  }
  for (const cmd of createTeamCommands({
    getTeamManager: () => teamManager,
    ensureTeam,
    registerMember: registerTeamMember
  })) {
    commandRegistry.register(cmd);
  }

  commandRegistry.register({
    name: "doctor",
    description: "Run runtime diagnostics",
    async execute({ stdout: out }) {
      out.write(`${await doctorService.formatReport()}\n`);
    }
  });

  commandRegistry.register({
    name: "resume",
    description: "Show resumable sessions or switch to one",
    async execute({ args: commandArgs, stdout: out }) {
      const value = commandArgs.trim();
      if (!value) {
        out.write(`${await sessionRecoveryService.formatSummary()}\n`);
        return;
      }
      if (value.startsWith("inspect ")) {
        const sessionIdToInspect = value.slice(8).trim();
        if (!sessionIdToInspect) {
          out.write("Usage: /resume inspect <sessionId>\n");
          return;
        }
        const details = await sessionRecoveryService.formatSessionDetails(sessionIdToInspect);
        out.write(`${details ?? `Session not found: ${sessionIdToInspect}`}\n`);
        return;
      }
      if (value.startsWith("preview ")) {
        const [sessionIdToInspect, rawLimit] = value.slice(8).trim().split(/\s+/);
        if (!sessionIdToInspect) {
          out.write("Usage: /resume preview <sessionId> [limit]\n");
          return;
        }
        const limit = rawLimit ? Number(rawLimit) : 8;
        const preview = await sessionRecoveryService.formatSessionPreview(
          sessionIdToInspect,
          Number.isFinite(limit) && limit > 0 ? limit : 8
        );
        out.write(`${preview ?? `Session not found: ${sessionIdToInspect}`}\n`);
        return;
      }
      await runtimeAgent.switchSession(value);
      await refreshRuntimePrompt();
      out.write(`Switched current runtime to session ${value}\n`);
    }
  });

  commandRegistry.register({
    name: "logs",
    description: "Show runtime log location",
    async execute({ args: commandArgs, stdout: out }) {
      const value = commandArgs.trim();
      if (!value || value === "path") {
        out.write(`Runtime log: ${runtimeLogger.getPath()}\n`);
        return;
      }
      if (value === "tail" || value.startsWith("tail ")) {
        const rawLimit = value.startsWith("tail ") ? Number(value.slice(5).trim()) : 20;
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 20;
        out.write(`${await runtimeLogger.formatRecent(limit)}\n`);
        return;
      }
      out.write("Usage: /logs [path|tail [count]]\n");
    }
  });

  commandRegistry.register({
    name: "worktree",
    description: "Inspect git worktree state",
    async execute({ stdout: out }) {
      const gitRoot = await getGitRoot(runtimeCwd);
      const worktrees = await listWorktrees(runtimeCwd);
      out.write(
        [
          `Git root: ${gitRoot ?? "(not a git repository)"}`,
          worktrees.length > 0
            ? `Worktrees:\n${worktrees.map(path => `  ${path}`).join("\n")}`
            : "Worktrees: none"
        ].join("\n") + "\n"
      );
    }
  });

  commandRegistry.register({
    name: "env",
    description: "Show runtime environment details",
    async execute({ stdout: out }) {
      out.write(`${formatShellInfo(await collectShellInfo(runtimeCwd))}\n`);
    }
  });

  commandRegistry.register({
    name: "version",
    description: "Show standalone project version details",
    async execute({ stdout: out }) {
      out.write(`${formatReleaseInfo(await collectReleaseInfo(projectRoot))}\n`);
    }
  });

  commandRegistry.register({
    name: "summary",
    description: "Summarize the current conversation transcript",
    async execute({ stdout: out, agent }) {
      out.write(`${formatMessageSummary(agent.getMessages())}\n`);
    }
  });

  commandRegistry.register({
    name: "persist",
    description: "Persist a runtime snapshot: /persist [name]",
    async execute({ args: commandArgs, stdout: out, agent, taskManager }) {
      const messages = agent.getMessages();
      const path = await filePersistenceService.persistSnapshot({
        fileName: commandArgs.trim() || undefined,
        cwd: runtimeCwd,
        sessionId: agent.getSessionId(),
        messageCount: messages.length,
        transcript: messages,
        recentMessages: messages.slice(-10),
        settings: settingsStore.getAll(),
        tasks: taskManager.list(),
        team: {
          name: activeTeamName,
          agentName: activeAgentName,
          role: defaultTeamRole
        }
      });
      out.write(`Snapshot persisted to ${path}\n`);
    }
  });

  commandRegistry.register({
    name: "snapshots",
    description: "List or inspect saved runtime snapshots",
    async execute({ args: commandArgs, stdout: out }) {
      const value = commandArgs.trim();
      if (!value || value === "list") {
        out.write(`${await filePersistenceService.formatSnapshots()}\n`);
        return;
      }
      if (value.startsWith("show ")) {
        out.write(`${await filePersistenceService.formatSnapshots(value.slice(5).trim())}\n`);
        return;
      }
      out.write("Usage: /snapshots [list|show <name>]\n");
    }
  });

  commandRegistry.register({
    name: "session-info",
    description: "Inspect a saved session transcript",
    async execute({ args: commandArgs, stdout: out, agent }) {
      const sessionIdToInspect = commandArgs.trim() || agent.getSessionId();
      const details = await sessionRecoveryService.formatSessionDetails(sessionIdToInspect);
      out.write(`${details ?? `Session not found: ${sessionIdToInspect}`}\n`);
    }
  });

  commandRegistry.register({
    name: "session-search",
    description: "Search across saved sessions",
    async execute({ args: commandArgs, stdout: out }) {
      const query = commandArgs.trim();
      if (!query) {
        out.write("Usage: /session-search <query>\n");
        return;
      }
      out.write(`${await sessionRecoveryService.formatSearchResults(query)}\n`);
    }
  });

  commandRegistry.register({
    name: "replay",
    description: "Clone a saved session or run a replay prompt from it",
    async execute({ args: commandArgs, stdout: out }) {
      const trimmed = commandArgs.trim();
      if (!trimmed) {
        out.write("Usage: /replay clone <sessionId> [targetSessionId] | /replay run <sessionId> <prompt>\n");
        return;
      }

      if (trimmed.startsWith("clone ")) {
        const [sourceSessionId, targetSessionId] = trimmed.slice(6).trim().split(/\s+/);
        if (!sourceSessionId) {
          out.write("Usage: /replay clone <sessionId> [targetSessionId]\n");
          return;
        }
        const cloned = await sessionRecoveryService.cloneSession(sourceSessionId, targetSessionId);
        if (!cloned) {
          out.write(`Session not found: ${sourceSessionId}\n`);
          return;
        }
        out.write(
          `Cloned ${cloned.messageCount} message(s) from ${cloned.sourceSessionId} to ${cloned.targetSessionId}\n`
        );
        return;
      }

      if (trimmed.startsWith("run ")) {
        const payload = trimmed.slice(4).trim();
        const firstSpace = payload.indexOf(" ");
        if (firstSpace <= 0) {
          out.write("Usage: /replay run <sessionId> <prompt>\n");
          return;
        }
        const sourceSessionId = payload.slice(0, firstSpace).trim();
        const replayPrompt = payload.slice(firstSpace + 1).trim();
        if (!replayPrompt) {
          out.write("Usage: /replay run <sessionId> <prompt>\n");
          return;
        }

        const cloned = await sessionRecoveryService.cloneSession(sourceSessionId);
        if (!cloned) {
          out.write(`Session not found: ${sourceSessionId}\n`);
          return;
        }

        const replayAgent = new Agent({
          modelClient,
          toolRegistry: runtimeToolRegistry,
          permissionGate,
          sessionStore,
          sessionId: cloned.targetSessionId,
          executionContext,
          hookRegistry,
          memoryManager,
          experienceManager
        });
        await replayAgent.init();
        const replayMessages = await replayAgent.handleUserInput(replayPrompt);
        await replayAgent.onSessionEnd();
        const rendered = renderDelegatedMessages(replayMessages);
        out.write(
          [
            `Replay session: ${cloned.targetSessionId}`,
            `Source session: ${cloned.sourceSessionId}`,
            rendered || "(no replay output)"
          ].join("\n") + "\n"
        );
        return;
      }

      out.write("Usage: /replay clone <sessionId> [targetSessionId] | /replay run <sessionId> <prompt>\n");
    }
  });

  commandRegistry.register({
    name: "provider",
    description: "Show or update model/provider configuration",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs) {
        out.write(`${providerConfigService.formatSummary()}\n`);
        return;
      }

      if (!commandArgs.startsWith("set ")) {
        out.write("Usage: /provider set <mode|provider|openaiModel|openaiBaseUrl> <value>\n");
        return;
      }

      const [, key, ...rest] = commandArgs.split(/\s+/);
      const value = rest.join(" ").trim();
      if (!key || !value) {
        out.write("Usage: /provider set <mode|provider|openaiModel|openaiBaseUrl> <value>\n");
        return;
      }

      if (key === "mode") {
        await providerConfigService.update({ modelMode: value });
      } else if (key === "provider") {
        await providerConfigService.update({ modelProvider: value });
      } else if (key === "openaiModel") {
        await providerConfigService.update({ openaiModel: value });
      } else if (key === "openaiBaseUrl") {
        await providerConfigService.update({ openaiBaseUrl: value });
      } else {
        out.write(`Unknown provider field: ${key}\n`);
        return;
      }

      out.write("Provider settings updated. Relaunch the session to rebuild the model client with the new provider settings.\n");
    }
  });

  commandRegistry.register({
    name: "permissions",
    description: "Show or update the permission policy",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs) {
        out.write(`${permissionPolicyService.formatSummary()}\n`);
        return;
      }

      if (!commandArgs.startsWith("set ")) {
        out.write("Usage: /permissions set <allow-all|ask|deny-flagged>\n");
        return;
      }

      const policy = commandArgs.slice(4).trim() as "allow-all" | "ask" | "deny-flagged";
      if (!["allow-all", "ask", "deny-flagged"].includes(policy)) {
        out.write("Usage: /permissions set <allow-all|ask|deny-flagged>\n");
        return;
      }
      await permissionPolicyService.setPolicy(policy);
      out.write(`Permission policy updated to ${policy}.\n`);
    }
  });

  commandRegistry.register({
    name: "hooks-control",
    description: "Show, enable, disable, or reload hooks",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs || commandArgs === "status") {
        out.write(`${hookControlService.formatSummary()}\n`);
        return;
      }
      if (commandArgs === "enable") {
        await hookControlService.setEnabled(true);
        const count = await hookControlService.reload();
        out.write(`Hooks enabled. Reloaded ${count} hook(s).\n`);
        return;
      }
      if (commandArgs === "disable") {
        await hookControlService.setEnabled(false);
        hookRegistry.clear();
        out.write("Hooks disabled.\n");
        return;
      }
      if (commandArgs === "reload") {
        const count = await hookControlService.reload();
        out.write(`Reloaded ${count} hook(s).\n`);
        return;
      }
      out.write("Usage: /hooks-control [status|enable|disable|reload]\n");
    }
  });

  commandRegistry.register({
    name: "plan-mode",
    description: "Show or toggle plan mode",
    async execute({ args: commandArgs, stdout: out }) {
      const action = commandArgs.trim();
      if (!action || action === "status") {
        out.write(`Plan mode: ${queryEngine.isPlanMode() ? "on" : "off"}\n`);
        return;
      }
      if (action === "on") {
        queryEngine.setPlanMode(true);
        out.write("Plan mode enabled.\n");
        return;
      }
      if (action === "off") {
        queryEngine.setPlanMode(false);
        out.write("Plan mode disabled.\n");
        return;
      }
      out.write("Usage: /plan-mode [status|on|off]\n");
    }
  });

  commandRegistry.register({
    name: "tool-search",
    description: "Search the registered tool catalog",
    async execute({ args: commandArgs, stdout: out }) {
      out.write(`${toolDiscoveryService.format(commandArgs.trim() || undefined)}\n`);
    }
  });

  commandRegistry.register({
    name: "agents",
    description: "List available agent profiles",
    async execute({ stdout: out }) {
      if (loadedProfiles.length === 0) {
        out.write("No agent profiles loaded. Add JSON files under .clean-agent/agents/\n");
        return;
      }
      out.write("Loaded agent profiles:\n");
      for (const profile of loadedProfiles) {
        const toolInfo = profile.allowedTools?.length
          ? `tools: ${profile.allowedTools.join(", ")}`
          : "tools: all";
        out.write(`  ${profile.name} — ${profile.description} (${toolInfo})\n`);
      }
    }
  });

  commandRegistry.register({
    name: "settings",
    description: "Show or update local settings: /settings set <key> <value>",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs) {
        out.write(`${settingsStore.formatSummary()}\n`);
        return;
      }

      if (!commandArgs.startsWith("set ")) {
        out.write("Usage: /settings set <key> <value>\n");
        return;
      }

      const [, key, ...rest] = commandArgs.split(/\s+/);
      const value = rest.join(" ").trim();
      if (!key) {
        out.write("Usage: /settings set <key> <value>\n");
        return;
      }

      await settingsStore.set(
        key as Parameters<typeof settingsStore.set>[0],
        (value || undefined) as never
      );

      if (key === "defaultAgentProfile") {
        activeProfile = findProfile(loadedProfiles, value || undefined);
      }
      if (key === "outputStyle") {
        activeOutputStyle = findOutputStyle(loadedOutputStyles, value || undefined);
        await refreshRuntimePrompt();
      }

      const immediate =
        key === "outputStyle"
          ? " Applied to the current session."
          : " Some settings apply on the next launched session.";
      out.write(`Updated setting ${key}.${immediate}\n`);
    }
  });

  commandRegistry.register({
    name: "output-style",
    description: "List or choose an output style",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs || commandArgs === "list") {
        if (loadedOutputStyles.length === 0) {
          out.write("No output styles loaded. Add Markdown files under .clean-agent/output-styles/\n");
          return;
        }
        out.write("Output styles:\n");
        for (const style of loadedOutputStyles) {
          const marker = activeOutputStyle?.name === style.name ? "*" : " ";
          out.write(` ${marker} ${style.name}\n`);
        }
        return;
      }

      if (!commandArgs.startsWith("set ")) {
        out.write("Usage: /output-style list | /output-style set <name>\n");
        return;
      }

      const name = commandArgs.slice(4).trim();
      const style = findOutputStyle(loadedOutputStyles, name);
      if (!style) {
        out.write(`Unknown output style: ${name}\n`);
        return;
      }
      activeOutputStyle = style;
      await settingsStore.set("outputStyle", style.name);
      await refreshRuntimePrompt();
      out.write(`Active output style set to ${style.name}. Current and future sessions will use it.\n`);
    }
  });

  commandRegistry.register({
    name: "decompose",
    description: "Break a goal into a task plan: /decompose <goal>",
    async execute({ args: commandArgs, stdout: out, executionContext: commandExecutionContext }) {
      const goal = commandArgs.trim();
      if (!goal) {
        out.write("Usage: /decompose <goal>\n");
        return;
      }
      const result = await taskDecomposeTool.execute({ goal }, commandExecutionContext);
      out.write(`${result.content}\n`);
    }
  });

  commandRegistry.register({
    name: "flags",
    description: "Show or toggle feature flags. /flags set <name> <value>",
    async execute({ args: cmdArgs, stdout: out }) {
      if (cmdArgs.startsWith("set ")) {
        const parts = cmdArgs.slice(4).trim().split(/\s+/);
        if (parts.length >= 2) {
          const [name, ...rest] = parts;
          const raw = rest.join(" ");
          const value = raw === "true" ? true : raw === "false" ? false : raw;
          await featureFlags.set(name, value);
          out.write(`Flag ${name} = ${String(value)}\n`);
          return;
        }
        out.write("Usage: /flags set <name> <value>\n");
        return;
      }
      out.write(`${featureFlags.formatSummary()}\n`);
    }
  });

  commandRegistry.register({
    name: "memory",
    description: "Show memory system status and entries",
    async execute({ args: commandArgs, stdout: out }) {
      if (commandArgs === "search" || commandArgs.startsWith("search ")) {
        const query = commandArgs.slice(7).trim();
        if (!query) {
          out.write("Usage: /memory search <query>\n");
          return;
        }
        const results = memoryManager.search(query);
        if (results.length === 0) {
          out.write("No memories matched.\n");
          return;
        }
        for (const entry of results) {
          out.write(`  [${entry.source}] ${entry.content}\n`);
        }
        return;
      }
      if (commandArgs === "dream") {
        const result = await memoryManager.dream();
        out.write(`Dream cycle complete: ${result.removed} entries removed.\n`);
        return;
      }
      out.write(`${memoryManager.formatSummary()}\n`);
    }
  });

  commandRegistry.register({
    name: "experience",
    description: "Show experience store status or current transfer decision",
    async execute({ args: commandArgs, stdout: out }) {
      if (commandArgs === "decision") {
        out.write(`${experienceManager.explainCurrentDecision()}\n`);
        return;
      }
      out.write(`${experienceManager.formatSummary()}\n`);
    }
  });

  commandRegistry.register({
    name: "skills",
    description: "List loaded skills",
    async execute({ stdout: out }) {
      if (loadedSkills.length === 0) {
        out.write("No skills loaded. Add skill folders to .clean-agent/skills/\n");
        return;
      }
      out.write("Loaded skills:\n");
      for (const skill of loadedSkills) {
        out.write(
          `  ${skill.name} v${skill.version} — ${skill.description} (${skill.tools.length} tools, ${skill.commands.length} commands)\n`
        );
      }
    }
  });

  commandRegistry.register({
    name: "hooks",
    description: "List registered hooks",
    async execute({ stdout: out }) {
      const hooks = hookRegistry.list();
      if (hooks.length === 0) {
        out.write("No hooks registered. Add hooks to .clean-agent/settings.json\n");
        return;
      }
      out.write("Registered hooks:\n");
      for (const hook of hooks) {
        const matcher = hook.matcher ? ` (matcher: ${hook.matcher})` : "";
        out.write(`  ${hook.event} [${hook.type}]${matcher}\n`);
      }
    }
  });

  const modelClient = createModelClient({
    mode: settingsStore.get("modelMode"),
    openaiBaseUrl: settingsStore.get("openaiBaseUrl"),
    openaiModel: settingsStore.get("openaiModel")
  });
  const permissionGate = new PermissionGate({
    policy: settingsStore.get("permissionPolicy") ?? "ask"
  });
  const runtimeServices = new RuntimeServiceSummary({
    settingsStore,
    featureFlags,
    memoryManager
  });
  const providerConfigService = new ProviderConfigService(settingsStore);
  const permissionPolicyService = new PermissionPolicyService({
    gate: permissionGate,
    settingsStore
  });
  const hookControlService = new HookControlService({
    hookRegistry,
    settingsStore,
    rootDir
  });
  const sessionBridge = new SessionBridge();
  const skillCatalog = new SkillCatalog(loadedSkills);
  const toolDiscoveryService = new ToolDiscoveryService(toolRegistry.list());
  const sessionRecoveryService = new SessionRecoveryService(sessionStore);
  const doctorService = new DoctorService({
    rootDir,
    settingsStore,
    featureFlags,
    taskManager,
    sessionStore
  });
  const taskFramework = new TaskFramework(rootDir);
  await taskFramework.init();
  let runtimeAgent: Agent;
  let refreshRuntimePrompt = async () => {};

  const createDelegate = async (
    prompt: string,
    options?: DelegateOptions
  ): Promise<string> => {
    const delegateCwd = resolve(options?.cwd ?? runtimeCwd);
    const delegateProfile = findProfile(loadedProfiles, options?.profile);
    const delegateToolRegistry = delegateProfile?.allowedTools?.length
      ? toolRegistry.subset(delegateProfile.allowedTools)
      : toolRegistry;
    const delegateOutputStyle = activeOutputStyle;
    let delegateAgent: Agent;
    const delegateExecutionContext: ToolExecutionContext = {
      cwd: delegateCwd,
      systemPromptAddendum: buildSystemAddendum({
        profile: delegateProfile,
        outputStyle: delegateOutputStyle
      }),
      getTranscript: () => delegateAgent.getMessages(),
      taskManager,
      ...(teamManager
        ? {
            teamManager,
            agentName: activeAgentName
          }
        : {}),
      delegate: (nestedPrompt, nestedOptions) =>
        createDelegate(nestedPrompt, {
          cwd: nestedOptions?.cwd ?? delegateCwd,
          profile: nestedOptions?.profile ?? delegateProfile?.name
        })
    };

    delegateAgent = new Agent({
      modelClient,
      toolRegistry: delegateToolRegistry,
      permissionGate,
      sessionStore,
      sessionId: randomUUID(),
      executionContext: delegateExecutionContext,
      hookRegistry,
      memoryManager,
      experienceManager
    });

    await delegateAgent.init();
    const messages = await delegateAgent.handleUserInput(prompt);
    await delegateAgent.onSessionEnd();
    return renderDelegatedMessages(messages);
  };

  const executionContext: ToolExecutionContext = {
    cwd: runtimeCwd,
    systemPromptAddendum: buildSystemAddendum({
      profile: activeProfile,
      outputStyle: activeOutputStyle
    }),
    getTranscript: () => runtimeAgent.getMessages(),
    taskManager,
    ...(teamManager
      ? {
          teamManager,
          agentName: activeAgentName
        }
      : {}),
    delegate: createDelegate
  };
  const extendedExecutionContext = executionContext as ToolExecutionContext & {
    teamManager?: TeamManager;
    agentName?: string;
    settingsStore?: SettingsStore;
    toolRegistry?: ToolRegistry;
  };
  syncTeamContext = () => {
    extendedExecutionContext.teamManager = teamManager ?? undefined;
    extendedExecutionContext.agentName = activeAgentName;
    extendedExecutionContext.settingsStore = settingsStore;
    extendedExecutionContext.toolRegistry = toolRegistry;
  };
  syncTeamContext();

  const runtimeToolRegistry = activeProfile?.allowedTools?.length
    ? toolRegistry.subset(activeProfile.allowedTools)
    : toolRegistry;

  runtimeAgent = new Agent({
    modelClient,
    toolRegistry: runtimeToolRegistry,
    permissionGate,
    sessionStore,
    sessionId,
    executionContext,
    hookRegistry,
    memoryManager,
    experienceManager
  });

  refreshRuntimePrompt = async () => {
    executionContext.systemPromptAddendum = buildSystemAddendum({
      profile: activeProfile,
      outputStyle: activeOutputStyle
    });
    await runtimeAgent.refreshContext();
  };

  const queryEngine = new QueryEngine(runtimeAgent);

  const loadedContextFiles = await runtimeAgent.init();
  const assistantSession = new AssistantSession(runtimeAgent);
  const proactiveScheduler = new ProactiveScheduler({ teamManager });
  const localTaskRunner = new LocalAgentTask({
    agent: runtimeAgent,
    description: "interactive local task"
  });

  commandRegistry.register({
    name: "assistant",
    description: "Show assistant session status or a suggested next step",
    async execute({ args: commandArgs, stdout: out }) {
      if (commandArgs.trim() === "next") {
        out.write(`${assistantSession.suggestNextAction()}\n`);
        return;
      }
      out.write(`${assistantSession.formatStatus()}\n`);
    }
  });

  commandRegistry.register({
    name: "bridge",
    description: "Export or inspect a bridge snapshot",
    async execute({ args: commandArgs, stdout: out }) {
      if (commandArgs.startsWith("export ")) {
        const path = commandArgs.slice(7).trim();
        if (!path) {
          out.write("Usage: /bridge export <path>\n");
          return;
        }
        const snapshotPath = await sessionBridge.exportSnapshot({
          path,
          sessionId: runtimeAgent.getSessionId(),
          cwd: runtimeCwd,
          messages: runtimeAgent.getMessages()
        });
        out.write(`Bridge snapshot exported to ${snapshotPath}\n`);
        return;
      }

      if (commandArgs.startsWith("import ")) {
        const path = commandArgs.slice(7).trim();
        if (!path) {
          out.write("Usage: /bridge import <path>\n");
          return;
        }
        const imported = await sessionBridge.importSnapshot({
          path,
          cwd: runtimeCwd
        });
        out.write(
          [
            `Snapshot session: ${imported.sessionId ?? "(unknown)"}`,
            `Messages: ${imported.messageCount}`,
            "Preview:",
            imported.preview
          ].join("\n") + "\n"
        );
        return;
      }

      if (commandArgs.startsWith("restore ")) {
        const parts = commandArgs.slice(8).trim().split(/\s+/);
        const [path, maybeSessionId] = parts;
        if (!path) {
          out.write("Usage: /bridge restore <path> [sessionId]\n");
          return;
        }
        const restored = await sessionBridge.restoreSnapshot({
          path,
          cwd: runtimeCwd,
          sessionStore,
          targetSessionId: maybeSessionId
        });
        out.write(
          `Restored ${restored.messageCount} message(s) into session ${restored.sessionId}\n`
        );
        return;
      }

      if (commandArgs.startsWith("restore-current ")) {
        const parts = commandArgs.slice(16).trim().split(/\s+/);
        const [path, maybeSessionId] = parts;
        if (!path) {
          out.write("Usage: /bridge restore-current <path> [sessionId]\n");
          return;
        }
        const restored = await sessionBridge.restoreSnapshot({
          path,
          cwd: runtimeCwd,
          sessionStore,
          targetSessionId: maybeSessionId
        });
        await runtimeAgent.switchSession(restored.sessionId);
        await refreshRuntimePrompt();
        out.write(
          `Restored ${restored.messageCount} message(s) and switched the current runtime to session ${restored.sessionId}\n`
        );
        return;
      }

      out.write("Usage: /bridge export <path> | /bridge import <path> | /bridge restore <path> [sessionId] | /bridge restore-current <path> [sessionId]\n");
    }
  });

  commandRegistry.register({
    name: "services",
    description: "Show runtime services summary",
    async execute({ stdout: out }) {
      out.write(`${runtimeServices.formatSummary()}\n`);
    }
  });

  commandRegistry.register({
    name: "skills-search",
    description: "Search the local skill catalog",
    async execute({ args: commandArgs, stdout: out }) {
      out.write(`${skillCatalog.formatSummary(commandArgs.trim() || undefined)}\n`);
    }
  });

  commandRegistry.register({
    name: "coordinator",
    description: "Coordinator actions: status | plan <goal> | assign | run <worker>",
    async execute({ args: commandArgs, stdout: out }) {
      if (!teamManager) {
        out.write("No team active.\n");
        return;
      }
      const activeCoordinator = new Coordinator(teamManager);
      if (!commandArgs || commandArgs === "status") {
        out.write(`${activeCoordinator.formatQueue()}\n`);
        return;
      }
      if (commandArgs.startsWith("plan ")) {
        const goal = commandArgs.slice(5).trim();
        if (!goal) {
          out.write("Usage: /coordinator plan <goal>\n");
          return;
        }
        const tasks = await activeCoordinator.planGoal(goal, activeAgentName);
        out.write(`Coordinator created ${tasks.length} task(s).\n`);
        return;
      }
      if (commandArgs === "assign") {
        const assignments = await activeCoordinator.autoAssignIdleWorkers();
        if (assignments.length === 0) {
          out.write("No assignments were made.\n");
          return;
        }
        out.write(
          assignments
            .map(assignment => `${assignment.worker} -> ${assignment.taskId}`)
            .join("\n") + "\n"
        );
        return;
      }
      if (commandArgs.startsWith("run ")) {
        const worker = commandArgs.slice(4).trim();
        if (!worker) {
          out.write("Usage: /coordinator run <worker>\n");
          return;
        }
        const results = await activeCoordinator.executeAssignedTasks({
          workerName: worker,
          runner: localTaskRunner
        });
        if (results.length === 0) {
          out.write(`No assigned runnable tasks for ${worker}.\n`);
          return;
        }
        out.write(
          results.map(result => `${result.taskId}: ${result.status}`).join("\n") + "\n"
        );
        return;
      }
      if (commandArgs.startsWith("auto-run ")) {
        const worker = commandArgs.slice(9).trim();
        if (!worker) {
          out.write("Usage: /coordinator auto-run <worker>\n");
          return;
        }
        const lines: string[] = [];
        for (let round = 0; round < 10; round += 1) {
          const assignments = await activeCoordinator.autoAssignIdleWorkers();
          if (assignments.length > 0) {
            lines.push(
              `assignments: ${assignments.map(item => `${item.worker}->${item.taskId}`).join(", ")}`
            );
          }
          const results = await activeCoordinator.executeAssignedTasks({
            workerName: worker,
            runner: localTaskRunner
          });
          if (results.length === 0) {
            if (assignments.length === 0) {
              break;
            }
            continue;
          }
          lines.push(...results.map(result => `${result.taskId}: ${result.status}`));
        }
        out.write(`${lines.length > 0 ? lines.join("\n") : `No runnable work found for ${worker}.`}\n`);
        return;
      }
      out.write("Usage: /coordinator status | /coordinator plan <goal> | /coordinator assign | /coordinator run <worker> | /coordinator auto-run <worker>\n");
    }
  });

  commandRegistry.register({
    name: "proactive",
    description: "Run or manage proactive scans",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs || commandArgs === "tick") {
        out.write(`${(await proactiveScheduler.scan()).join("\n")}\n`);
        return;
      }
      if (commandArgs === "status") {
        out.write(`${proactiveScheduler.status()}\n`);
        return;
      }
      if (commandArgs.startsWith("start")) {
        const raw = commandArgs.split(/\s+/)[1];
        const intervalMs = raw ? Number(raw) : 15_000;
        out.write(
          `${proactiveScheduler.start(intervalMs, messages => {
            stdout.write(`\n${yellow("[proactive]")} ${messages.join(" | ")}\n> `);
          })}\n`
        );
        return;
      }
      if (commandArgs === "stop") {
        out.write(`${proactiveScheduler.stop()}\n`);
        return;
      }
      out.write("Usage: /proactive tick | /proactive status | /proactive start [ms] | /proactive stop\n");
    }
  });

  commandRegistry.register({
    name: "task-runs",
    description: "Inspect the standalone task framework",
    async execute({ args: commandArgs, stdout: out }) {
      if (!commandArgs) {
        out.write(`${taskFramework.formatSummary()}\n`);
        return;
      }
      const record = taskFramework.get(commandArgs.trim());
      if (!record) {
        out.write(`Task run not found: ${commandArgs.trim()}\n`);
        return;
      }
      out.write(
        [
          `Task Run: ${record.id}`,
          `Title: ${record.title}`,
          `Status: ${record.status}`,
          `Prompt: ${record.prompt}`,
          record.output ? `Output:\n${record.output}` : "",
          record.error ? `Error:\n${record.error}` : ""
        ]
          .filter(Boolean)
          .join("\n") + "\n"
      );
    }
  });

  commandRegistry.register({
    name: "task-run",
    description: "Run a one-off local task through the agent",
    async execute({ args: commandArgs, stdout: out }) {
      const prompt = commandArgs.trim();
      if (!prompt) {
        out.write("Usage: /task-run <prompt>\n");
        return;
      }
      const run = await taskFramework.create({
        title: prompt.slice(0, 80),
        prompt
      });
      await taskFramework.markRunning(run.id);
      try {
        const result = await localTaskRunner.runDetailed(prompt);
        await taskFramework.markCompleted(run.id, result.output);
        out.write(`${result.output}\n`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await taskFramework.markFailed(run.id, message);
        out.write(`Task failed: ${message}\n`);
      }
    }
  });

  const promptInput = await getPromptInput(args);
  if (promptInput !== null) {
    await streamAgentResponse({
      agent: runtimeAgent,
      prompt: promptInput.trim(),
      out: stdout,
      useSpinner: false
    });
    await runtimeAgent.onSessionEnd();
    await runtimeLogger.log({
      type: "session_end",
      message: `Session ${runtimeAgent.getSessionId()} ended`,
      data: { sessionId: runtimeAgent.getSessionId(), mode: "single-shot" }
    });
    await sessionLock.release();
    mcpManager.disconnectAll();
    return;
  }

  const services: RuntimeServices = {
    taskManager,
    sessionStore,
    hookRegistry,
    memoryManager,
    toolRegistry,
    commandRegistry,
    mcpManager,
    loadedSkills,
    loadedProfiles,
    loadedOutputStyles,
    loadedContextFiles,
    runtimeAgent,
    executionContext
  };

  const rl = createInterface({ input: stdin, output: stdout });
  stdout.write(
    renderWelcomeScreen({
      sessionId,
      loadedContextFiles: services.loadedContextFiles,
      loadedSkills: services.loadedSkills,
      loadedProfiles: services.loadedProfiles,
      loadedOutputStyles: services.loadedOutputStyles,
      activeProfile,
      activeOutputStyle,
      activeTeamName,
      activeAgentName
    })
  );

  const visibleHistoryCount = runtimeAgent
    .getMessages()
    .filter((message, index) => !(index === 0 && message.role === "system")).length;
  stdout.write(
    `${dim("resume status:")} ${
      visibleHistoryCount > 0
        ? `restored ${visibleHistoryCount} visible message${visibleHistoryCount === 1 ? "" : "s"}`
        : "session loaded, but no visible prior conversation"
    }\n`
  );

  const startupTranscript = renderFullTranscript(runtimeAgent.getMessages());
  if (startupTranscript) {
    stdout.write(startupTranscript);
  }

  const commandContext = {
    args: "",
    stdout,
    agent: runtimeAgent,
    sessionStore,
    taskManager,
    toolRegistry,
    executionContext
  };

  while (true) {
    let line: string;
    try {
      line = (await rl.question(renderInputPrompt())).trim();
    } catch (error) {
      const code =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof error.code === "string"
          ? error.code
          : "";

      if (code === "ERR_USE_AFTER_CLOSE") {
        break;
      }

      throw error;
    }

    if (!line) {
      continue;
    }
    if (line === "exit" || line === "quit") {
      break;
    }

    if (line.startsWith("/")) {
      if (line === "/") {
        stdout.write(
          `${formatCommandSuggestions(
            commandRegistry.suggest("", 12),
            "Slash commands"
          )}\n`
        );
        continue;
      }

      const handled = await commandRegistry.tryExecute(line, commandContext);
      if (handled) {
        continue;
      }
      const commandName = line.split(" ")[0];
      const suggestions = commandRegistry.suggest(commandName, 6);
      stdout.write(
        `${red("Unknown command:")} ${commandName}\n${formatCommandSuggestions(
          suggestions,
          "Did you mean:"
        )}\n`
      );
      continue;
    }

    let inStream = false;
    let sawStreamTokens = false;
    let streamBuffer = "";
    let spinner: Spinner | null = null;

    for await (const event of queryEngine.run(line)) {
      if (event.type === "token") {
        if (spinner) {
          spinner.stop();
          spinner = null;
        }
        inStream = true;
        sawStreamTokens = true;
        streamBuffer += event.text;
        continue;
      }

      if (inStream && streamBuffer) {
        stdout.write(
          `${formatMessage({
            role: "assistant",
            content: streamBuffer,
            timestamp: new Date().toISOString()
          })}\n`
        );
        streamBuffer = "";
        inStream = false;
      }

      if (event.type === "status") {
        if (spinner) {
          spinner.stop();
        }
        spinner = new Spinner(event.message).start();
        continue;
      }

      spinner = resolveSpinnerForMessage(spinner, event.message);

      if (event.message.role === "user") {
        continue;
      }

      if (event.message.role === "assistant" && sawStreamTokens) {
        sawStreamTokens = false;
        continue;
      }

      const rendered = formatEvent(event);
      if (rendered) {
        stdout.write(`${rendered}\n`);
      }
    }
    if (spinner) {
      spinner.stop();
    }
    if (inStream && streamBuffer) {
      stdout.write(
        `${formatMessage({
          role: "assistant",
          content: streamBuffer,
          timestamp: new Date().toISOString()
        })}\n`
      );
    }
  }

  await runtimeAgent.onSessionEnd();
  await runtimeLogger.log({
    type: "session_end",
    message: `Session ${runtimeAgent.getSessionId()} ended`,
    data: { sessionId: runtimeAgent.getSessionId() }
  });
  await sessionLock.release();
  mcpManager.disconnectAll();
  rl.close();
}
