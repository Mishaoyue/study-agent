import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Mailbox, type TeammateMessage } from "./Mailbox.js";
import { TaskBoard, type TeamTask } from "./TaskBoard.js";
import { randomUUID } from "node:crypto";

/**
 * Manages a team of agents with coordinator/worker roles.
 *
 * Coordinator:
 *   - Creates tasks on the TaskBoard
 *   - Dispatches tasks to workers via Mailbox
 *   - Monitors progress and collects results
 *
 * Worker:
 *   - Claims tasks from the TaskBoard
 *   - Sends results back via Mailbox
 *   - Notifies when idle
 */

export type TeamMember = {
  name: string;
  role: "coordinator" | "worker";
  status: "active" | "idle" | "busy";
  currentTaskId?: string;
};

export class TeamManager {
  private readonly teamName: string;
  private readonly teamDir: string;
  readonly mailbox: Mailbox;
  readonly taskBoard: TaskBoard;
  private readonly members = new Map<string, TeamMember>();

  constructor(baseDir: string, teamName: string) {
    this.teamName = teamName;
    this.teamDir = join(baseDir, "teams", teamName);
    this.mailbox = new Mailbox(this.teamDir);
    this.taskBoard = new TaskBoard(this.teamDir);
  }

  async init(): Promise<void> {
    await mkdir(this.teamDir, { recursive: true });
    await this.mailbox.init();
    await this.taskBoard.init();
  }

  // =========================================================================
  // Member management
  // =========================================================================

  registerMember(name: string, role: "coordinator" | "worker"): TeamMember {
    const member: TeamMember = { name, role, status: "active" };
    this.members.set(name, member);
    return member;
  }

  getMember(name: string): TeamMember | undefined {
    return this.members.get(name);
  }

  listMembers(): TeamMember[] {
    return Array.from(this.members.values());
  }

  // =========================================================================
  // Coordinator actions
  // =========================================================================

  /**
   * Coordinator creates a task and optionally assigns it to a worker.
   */
  async dispatchTask(input: {
    title: string;
    description: string;
    coordinator: string;
    assignTo?: string;
    blockedBy?: string[];
    priority?: number;
  }): Promise<TeamTask> {
    const task = await this.taskBoard.createTask({
      title: input.title,
      description: input.description,
      createdBy: input.coordinator,
      blockedBy: input.blockedBy,
      priority: input.priority
    });

    // If explicitly assigned, send a task_request message
    if (input.assignTo) {
      await this.mailbox.send({
        id: `msg_${randomUUID().slice(0, 8)}`,
        from: input.coordinator,
        to: input.assignTo,
        text: `Task assigned: ${task.title}\n\n${task.description}`,
        timestamp: new Date().toISOString(),
        read: false,
        type: "task_request",
        metadata: { taskId: task.id }
      });
    }

    return task;
  }

  /**
   * Coordinator broadcasts a message to all workers.
   */
  async broadcast(from: string, text: string): Promise<void> {
    for (const [name, member] of this.members) {
      if (member.role === "worker") {
        await this.mailbox.send({
          id: `msg_${randomUUID().slice(0, 8)}`,
          from,
          to: name,
          text,
          timestamp: new Date().toISOString(),
          read: false,
          type: "chat"
        });
      }
    }
  }

  // =========================================================================
  // Worker actions
  // =========================================================================

  /**
   * Worker claims the next available task.
   */
  async claimNextTask(workerName: string): Promise<TeamTask | null> {
    const available = this.taskBoard.getAvailableTasks();
    if (available.length === 0) return null;

    // Try to claim, starting from highest priority
    for (const task of available) {
      const result = await this.taskBoard.claimTask(task.id, workerName);
      if (result.ok) {
        const member = this.members.get(workerName);
        if (member) {
          member.status = "busy";
          member.currentTaskId = task.id;
        }
        await this.taskBoard.startTask(task.id, workerName);
        return task;
      }
    }

    return null;
  }

  /**
   * Worker reports task completion.
   */
  async reportCompletion(
    workerName: string,
    taskId: string,
    result: string
  ): Promise<void> {
    await this.taskBoard.completeTask(taskId, workerName, result);

    const member = this.members.get(workerName);
    if (member) {
      member.status = "idle";
      member.currentTaskId = undefined;
    }

    // Notify coordinator(s)
    for (const [name, m] of this.members) {
      if (m.role === "coordinator") {
        await this.mailbox.send({
          id: `msg_${randomUUID().slice(0, 8)}`,
          from: workerName,
          to: name,
          text: `Task ${taskId} completed.\n\nResult: ${result}`,
          timestamp: new Date().toISOString(),
          read: false,
          type: "task_result",
          metadata: { taskId, status: "completed" }
        });
      }
    }
  }

  /**
   * Worker reports task failure.
   */
  async reportFailure(
    workerName: string,
    taskId: string,
    reason: string
  ): Promise<void> {
    await this.taskBoard.failTask(taskId, workerName, reason);

    const member = this.members.get(workerName);
    if (member) {
      member.status = "idle";
      member.currentTaskId = undefined;
    }

    for (const [name, m] of this.members) {
      if (m.role === "coordinator") {
        await this.mailbox.send({
          id: `msg_${randomUUID().slice(0, 8)}`,
          from: workerName,
          to: name,
          text: `Task ${taskId} failed: ${reason}`,
          timestamp: new Date().toISOString(),
          read: false,
          type: "task_result",
          metadata: { taskId, status: "failed" }
        });
      }
    }
  }

  /**
   * Worker sends an idle notification.
   */
  async notifyIdle(workerName: string): Promise<void> {
    const member = this.members.get(workerName);
    if (member) member.status = "idle";

    for (const [name, m] of this.members) {
      if (m.role === "coordinator") {
        await this.mailbox.send({
          id: `msg_${randomUUID().slice(0, 8)}`,
          from: workerName,
          to: name,
          text: `Worker ${workerName} is idle and available for tasks.`,
          timestamp: new Date().toISOString(),
          read: false,
          type: "idle_notification"
        });
      }
    }
  }

  // =========================================================================
  // Messaging
  // =========================================================================

  /**
   * Send a direct message between agents.
   */
  async sendMessage(from: string, to: string, text: string): Promise<void> {
    await this.mailbox.send({
      id: `msg_${randomUUID().slice(0, 8)}`,
      from,
      to,
      text,
      timestamp: new Date().toISOString(),
      read: false,
      type: "chat"
    });
  }

  /**
   * Format a summary of team status.
   */
  formatStatus(): string {
    const lines: string[] = [
      `Team: ${this.teamName}`,
      `Members: ${this.members.size}`
    ];

    for (const member of this.members.values()) {
      const taskInfo = member.currentTaskId ? ` (task: ${member.currentTaskId})` : "";
      lines.push(`  ${member.name} [${member.role}] ${member.status}${taskInfo}`);
    }

    lines.push(this.taskBoard.formatSummary());
    return lines.join("\n");
  }
}
