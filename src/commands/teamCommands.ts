import type { SlashCommand } from "./CommandRegistry.js";
import type { TeamManager } from "../team/TeamManager.js";

type TeamHooks = {
  getTeamManager(): TeamManager | null;
  ensureTeam(name: string): Promise<TeamManager>;
  registerMember(
    name: string,
    role: "coordinator" | "worker"
  ): Promise<void>;
};

function splitByMarker(input: string, marker = "::"): string[] {
  return input
    .split(marker)
    .map(part => part.trim())
    .filter(Boolean);
}

export function createTeamCommands(hooks: TeamHooks): SlashCommand[] {
  const teamStatusCommand: SlashCommand = {
    name: "team",
    description: "Show team status or create one: /team create <name>",
    async execute({ args, stdout }) {
      const [action, ...rest] = args.trim().split(/\s+/).filter(Boolean);

      if (!action) {
        const tm = hooks.getTeamManager();
        if (!tm) {
          stdout.write("No team active. Use /team create <name> to start one.\n");
          return;
        }
        stdout.write(`${tm.formatStatus()}\n`);
        return;
      }

      if (action === "create") {
        const name = rest.join(" ").trim();
        if (!name) {
          stdout.write("Usage: /team create <name>\n");
          return;
        }
        const tm = await hooks.ensureTeam(name);
        await hooks.registerMember("coordinator", "coordinator");
        stdout.write(`Team ready.\n${tm.formatStatus()}\n`);
        return;
      }

      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active. Use /team create <name> to start one.\n");
        return;
      }
      stdout.write(`${tm.formatStatus()}\n`);
    }
  };

  const teamMemberCommand: SlashCommand = {
    name: "team-member",
    description: "Register a team member: /team-member <name> <coordinator|worker>",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const [name, role] = args.trim().split(/\s+/);
      if (!name || (role !== "coordinator" && role !== "worker")) {
        stdout.write("Usage: /team-member <name> <coordinator|worker>\n");
        return;
      }
      await hooks.registerMember(name, role);
      stdout.write(`Registered ${name} as ${role}.\n`);
    }
  };

  const teamTasksCommand: SlashCommand = {
    name: "team-tasks",
    description: "List team task board",
    async execute({ stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const tasks = tm.taskBoard.getAllTasks();
      if (tasks.length === 0) {
        stdout.write("No tasks on the board.\n");
        return;
      }
      for (const task of tasks) {
        const owner = task.owner ? ` -> ${task.owner}` : "";
        const blockers = task.blockedBy?.length ? ` | blocked by ${task.blockedBy.join(",")}` : "";
        stdout.write(`  ${task.id} [${task.status}]${owner} | ${task.title}${blockers}\n`);
      }
    }
  };

  const teamAddTaskCommand: SlashCommand = {
    name: "team-add-task",
    description: "Create a team task: /team-add-task <title> :: <description> [:: <assignee>]",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const parts = splitByMarker(args);
      if (parts.length < 2) {
        stdout.write("Usage: /team-add-task <title> :: <description> [:: <assignee>]\n");
        return;
      }
      const [title, description, assignee] = parts;
      const task = await tm.dispatchTask({
        title,
        description,
        coordinator: "coordinator",
        assignTo: assignee
      });
      stdout.write(`Created task ${task.id}: ${task.title}\n`);
    }
  };

  const teamClaimCommand: SlashCommand = {
    name: "team-claim",
    description: "Claim the next available task: /team-claim <worker-name>",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const worker = args.trim();
      if (!worker) {
        stdout.write("Usage: /team-claim <worker-name>\n");
        return;
      }
      if (!tm.getMember(worker)) {
        await hooks.registerMember(worker, "worker");
      }
      const task = await tm.claimNextTask(worker);
      if (!task) {
        stdout.write("No claimable tasks available.\n");
        return;
      }
      stdout.write(`${worker} claimed ${task.id}: ${task.title}\n`);
    }
  };

  const teamCompleteCommand: SlashCommand = {
    name: "team-complete",
    description: "Complete a task: /team-complete <worker> <taskId> :: <result>",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const [head, result] = splitByMarker(args);
      if (!head || !result) {
        stdout.write("Usage: /team-complete <worker> <taskId> :: <result>\n");
        return;
      }
      const [worker, taskId] = head.split(/\s+/);
      if (!worker || !taskId) {
        stdout.write("Usage: /team-complete <worker> <taskId> :: <result>\n");
        return;
      }
      await tm.reportCompletion(worker, taskId, result);
      stdout.write(`Marked ${taskId} complete by ${worker}.\n`);
    }
  };

  const teamInboxCommand: SlashCommand = {
    name: "team-inbox",
    description: "Check messages in an inbox: /team-inbox <agent-name>",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const name = args.trim() || "coordinator";
      const messages = await tm.mailbox.receive(name, false);
      if (messages.length === 0) {
        stdout.write(`No messages for ${name}.\n`);
        return;
      }
      for (const message of messages.slice(-20)) {
        const readMark = message.read ? "✓" : "•";
        stdout.write(`  ${readMark} [${message.type}] from ${message.from}: ${message.text.slice(0, 120)}\n`);
      }
    }
  };

  const teamMessageCommand: SlashCommand = {
    name: "team-message",
    description: "Send a direct message: /team-message <from> <to> :: <text>",
    async execute({ args, stdout }) {
      const tm = hooks.getTeamManager();
      if (!tm) {
        stdout.write("No team active.\n");
        return;
      }
      const [head, text] = splitByMarker(args);
      if (!head || !text) {
        stdout.write("Usage: /team-message <from> <to> :: <text>\n");
        return;
      }
      const [from, to] = head.split(/\s+/);
      if (!from || !to) {
        stdout.write("Usage: /team-message <from> <to> :: <text>\n");
        return;
      }
      if (!tm.getMember(from)) {
        await hooks.registerMember(from, "worker");
      }
      if (!tm.getMember(to)) {
        await hooks.registerMember(to, "worker");
      }
      await tm.sendMessage(from, to, text);
      stdout.write(`Message sent from ${from} to ${to}.\n`);
    }
  };

  return [
    teamStatusCommand,
    teamMemberCommand,
    teamTasksCommand,
    teamAddTaskCommand,
    teamClaimCommand,
    teamCompleteCommand,
    teamInboxCommand,
    teamMessageCommand
  ];
}
