import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * File-based mailbox for inter-agent communication.
 *
 * Each agent has an inbox file at:
 *   ~/.clean-agent/teams/{teamName}/inboxes/{agentName}.json
 *
 * Messages are appended atomically. Readers poll for new messages.
 */

export type TeammateMessage = {
  id: string;
  from: string;
  to: string;
  text: string;
  timestamp: string;
  read: boolean;
  type: "chat" | "task_request" | "task_result" | "idle_notification"
    | "shutdown_request" | "shutdown_approved";
  metadata?: Record<string, unknown>;
};

export class Mailbox {
  private readonly baseDir: string;

  constructor(teamDir: string) {
    this.baseDir = join(teamDir, "inboxes");
  }

  async init(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
  }

  /**
   * Send a message to an agent's inbox.
   */
  async send(message: TeammateMessage): Promise<void> {
    const inboxPath = this.inboxPath(message.to);
    const messages = await this.loadInbox(message.to);
    messages.push(message);
    await writeFile(inboxPath, JSON.stringify(messages, null, 2), "utf8");
  }

  /**
   * Read all messages for an agent (optionally only unread).
   */
  async receive(agentName: string, unreadOnly = true): Promise<TeammateMessage[]> {
    const messages = await this.loadInbox(agentName);
    if (!unreadOnly) return messages;
    return messages.filter(m => !m.read);
  }

  /**
   * Mark messages as read.
   */
  async markRead(agentName: string, messageIds: string[]): Promise<void> {
    const messages = await this.loadInbox(agentName);
    const idSet = new Set(messageIds);
    for (const m of messages) {
      if (idSet.has(m.id)) m.read = true;
    }
    await writeFile(this.inboxPath(agentName), JSON.stringify(messages, null, 2), "utf8");
  }

  /**
   * Poll for messages matching a filter. Returns first match or null.
   */
  async poll(
    agentName: string,
    filter: (m: TeammateMessage) => boolean
  ): Promise<TeammateMessage | null> {
    const messages = await this.loadInbox(agentName);
    return messages.find(m => !m.read && filter(m)) ?? null;
  }

  /**
   * List all agents that have inboxes.
   */
  async listAgents(): Promise<string[]> {
    try {
      const { readdir } = await import("node:fs/promises");
      const entries = await readdir(this.baseDir);
      return entries
        .filter(e => e.endsWith(".json"))
        .map(e => e.replace(".json", ""));
    } catch {
      return [];
    }
  }

  private inboxPath(agentName: string): string {
    return join(this.baseDir, `${agentName}.json`);
  }

  private async loadInbox(agentName: string): Promise<TeammateMessage[]> {
    try {
      const content = await readFile(this.inboxPath(agentName), "utf8");
      return JSON.parse(content) as TeammateMessage[];
    } catch {
      return [];
    }
  }
}
