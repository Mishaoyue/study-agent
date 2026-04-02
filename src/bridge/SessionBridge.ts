import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ChatMessage } from "../types.js";
import type { SessionStore } from "../agent/SessionStore.js";

export class SessionBridge {
  async exportSnapshot(input: {
    path: string;
    sessionId: string;
    cwd: string;
    messages: ChatMessage[];
  }): Promise<string> {
    const absolutePath = resolve(input.cwd, input.path);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(
      absolutePath,
      JSON.stringify(
        {
          sessionId: input.sessionId,
          exportedAt: new Date().toISOString(),
          messageCount: input.messages.length,
          messages: input.messages
        },
        null,
        2
      ),
      "utf8"
    );
    return absolutePath;
  }

  async importSnapshot(input: {
    path: string;
    cwd: string;
  }): Promise<{ sessionId?: string; messageCount: number; preview: string }> {
    const parsed = await this.readSnapshot(input);
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const preview = messages
      .slice(-3)
      .map(message => `[${message.role}] ${message.content}`)
      .join("\n");

    return {
      sessionId: parsed.sessionId,
      messageCount: messages.length,
      preview: preview || "(no messages)"
    };
  }

  async restoreSnapshot(input: {
    path: string;
    cwd: string;
    sessionStore: SessionStore;
    targetSessionId?: string;
  }): Promise<{ sessionId: string; messageCount: number }> {
    const parsed = await this.readSnapshot(input);
    const sessionId = input.targetSessionId ?? parsed.sessionId ?? `restored-${Date.now()}`;
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    await input.sessionStore.save(sessionId, messages);
    return {
      sessionId,
      messageCount: messages.length
    };
  }

  private async readSnapshot(input: {
    path: string;
    cwd: string;
  }): Promise<{ sessionId?: string; messages?: ChatMessage[] }> {
    const absolutePath = resolve(input.cwd, input.path);
    const content = await readFile(absolutePath, "utf8");
    return JSON.parse(content) as {
      sessionId?: string;
      messages?: ChatMessage[];
    };
  }
}
