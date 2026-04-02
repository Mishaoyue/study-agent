import type { TeamManager } from "../team/TeamManager.js";

export class ProactiveScheduler {
  private readonly teamManager?: TeamManager;
  private timer: NodeJS.Timeout | null = null;
  private intervalMs: number | null = null;
  private lastTickAt: string | null = null;

  constructor(input: { teamManager?: TeamManager | null }) {
    this.teamManager = input.teamManager ?? undefined;
  }

  async scan(): Promise<string[]> {
    const notices: string[] = [];

    if (!this.teamManager) {
      return ["No team is active, so there is nothing proactive to scan."];
    }

    const available = this.teamManager.taskBoard.getAvailableTasks();
    if (available.length > 0) {
      notices.push(`There are ${available.length} claimable task(s) waiting on the board.`);
    }

    const busyWorkers = this.teamManager
      .listMembers()
      .filter(member => member.role === "worker" && member.status === "busy");
    if (busyWorkers.length > 0) {
      notices.push(`Busy workers: ${busyWorkers.map(worker => worker.name).join(", ")}`);
    }

    const idleWorkers = this.teamManager
      .listMembers()
      .filter(member => member.role === "worker" && member.status !== "busy");
    if (available.length > 0 && idleWorkers.length > 0) {
      notices.push(
        `Idle workers available for assignment: ${idleWorkers.map(worker => worker.name).join(", ")}`
      );
    }

    if (notices.length === 0) {
      notices.push("Nothing needs proactive attention right now.");
    }

    return notices;
  }

  start(intervalMs: number, onTick?: (messages: string[]) => void): string {
    this.stop();
    this.intervalMs = intervalMs;
    this.timer = setInterval(() => {
      void this.scan().then(messages => {
        this.lastTickAt = new Date().toISOString();
        onTick?.(messages);
      });
    }, intervalMs);
    return `Proactive scheduler started (${intervalMs}ms interval).`;
  }

  stop(): string {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const wasRunning = this.intervalMs !== null;
    this.intervalMs = null;
    return wasRunning
      ? "Proactive scheduler stopped."
      : "Proactive scheduler was not running.";
  }

  status(): string {
    if (!this.timer || this.intervalMs === null) {
      return "Proactive scheduler: stopped";
    }
    return `Proactive scheduler: running every ${this.intervalMs}ms (last tick: ${this.lastTickAt ?? "never"})`;
  }
}
