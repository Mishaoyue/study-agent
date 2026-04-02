import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ChatMessage } from "../types.js";

export class SessionStore {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }

  async load(sessionId: string): Promise<ChatMessage[]> {
    const filePath = join(this.baseDir, `${sessionId}.json`);

    try {
      const content = await readFile(filePath, "utf8");
      return JSON.parse(content) as ChatMessage[];
    } catch {
      return [];
    }
  }

  async save(sessionId: string, messages: ChatMessage[]): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    const filePath = join(this.baseDir, `${sessionId}.json`);
    await writeFile(filePath, JSON.stringify(messages, null, 2), "utf8");
  }

  async listSessions(): Promise<
    Array<{ sessionId: string; updatedAt: string; messageCount: number }>
  > {
    await mkdir(this.baseDir, { recursive: true });
    const files = await readdir(this.baseDir, { withFileTypes: true });
    const sessions: Array<{
      sessionId: string;
      updatedAt: string;
      messageCount: number;
    }> = [];

    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith(".json")) {
        continue;
      }

      const sessionId = file.name.replace(/\.json$/, "");
      const messages = await this.load(sessionId);
      const updatedAt =
        messages[messages.length - 1]?.timestamp ??
        new Date(0).toISOString();
      sessions.push({
        sessionId,
        updatedAt,
        messageCount: messages.length
      });
    }

    return sessions.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
}
