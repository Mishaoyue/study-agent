import type { SessionStore } from "../../agent/SessionStore.js";
import { summarizeMessages } from "../../utils/messageSummary.js";
import type { ChatMessage } from "../../types.js";
import { randomUUID } from "node:crypto";

type SessionInspection = {
  sessionId: string;
  messages: ChatMessage[];
};

type SessionSearchMatch = {
  sessionId: string;
  role: string;
  timestamp: string;
  preview: string;
};

export class SessionRecoveryService {
  private readonly sessionStore: SessionStore;

  constructor(sessionStore: SessionStore) {
    this.sessionStore = sessionStore;
  }

  async getLatestSessionId(): Promise<string | null> {
    const latest = (await this.sessionStore.listSessions())[0];
    return latest?.sessionId ?? null;
  }

  async formatSummary(): Promise<string> {
    const sessions = await this.sessionStore.listSessions();
    if (sessions.length === 0) {
      return "Session Recovery\n  No saved sessions found.";
    }
    return [
      "Session Recovery",
      ...sessions.slice(0, 10).map(
        session =>
          `  ${session.sessionId} | messages=${session.messageCount} | updated=${session.updatedAt}`
      )
    ].join("\n");
  }

  async inspectSession(sessionId: string): Promise<SessionInspection | null> {
    const messages = await this.sessionStore.load(sessionId);
    if (messages.length === 0) {
      const known = await this.sessionStore.listSessions();
      if (!known.some(session => session.sessionId === sessionId)) {
        return null;
      }
    }
    return { sessionId, messages };
  }

  async formatSessionDetails(sessionId: string): Promise<string | null> {
    const inspection = await this.inspectSession(sessionId);
    if (!inspection) {
      return null;
    }

    const summary = summarizeMessages(inspection.messages);
    const latestMessages = inspection.messages.slice(-5);
    return [
      `Session ${inspection.sessionId}`,
      `Messages: ${summary.total}`,
      `Roles: ${Object.entries(summary.byRole)
        .map(([role, count]) => `${role}=${count}`)
        .join(", ") || "none"}`,
      summary.timeRange
        ? `Window: ${summary.timeRange.first} -> ${summary.timeRange.last}`
        : "Window: empty",
      latestMessages.length > 0 ? "Recent messages:" : "Recent messages: none",
      ...latestMessages.map(message => {
        const prefix = message.name ? `${message.role}:${message.name}` : message.role;
        const preview = message.content.replace(/\s+/g, " ").trim().slice(0, 160);
        return `  [${prefix}] ${preview}`;
      })
    ].join("\n");
  }

  async formatSessionPreview(sessionId: string, limit = 8): Promise<string | null> {
    const inspection = await this.inspectSession(sessionId);
    if (!inspection) {
      return null;
    }

    const recentMessages = inspection.messages.slice(-Math.max(1, limit));
    return [
      `Session Preview ${inspection.sessionId}`,
      `Messages shown: ${recentMessages.length}/${inspection.messages.length}`,
      ...recentMessages.map(message => {
        const prefix = message.name ? `${message.role}:${message.name}` : message.role;
        return `  [${prefix}] ${message.content.replace(/\s+/g, " ").trim().slice(0, 200)}`;
      })
    ].join("\n");
  }

  async searchSessions(query: string, limit = 20): Promise<SessionSearchMatch[]> {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return [];
    }

    const sessions = await this.sessionStore.listSessions();
    const matches: SessionSearchMatch[] = [];
    for (const session of sessions) {
      const messages = await this.sessionStore.load(session.sessionId);
      for (const message of messages) {
        if (!message.content.toLowerCase().includes(normalized)) {
          continue;
        }
        matches.push({
          sessionId: session.sessionId,
          role: message.name ? `${message.role}:${message.name}` : message.role,
          timestamp: message.timestamp,
          preview: message.content.replace(/\s+/g, " ").trim().slice(0, 180)
        });
        if (matches.length >= limit) {
          return matches;
        }
      }
    }
    return matches;
  }

  async formatSearchResults(query: string, limit = 20): Promise<string> {
    const matches = await this.searchSessions(query, limit);
    if (matches.length === 0) {
      return `Session Search\n  No matches for: ${query}`;
    }
    return [
      `Session Search (${matches.length} match${matches.length === 1 ? "" : "es"})`,
      ...matches.map(
        match =>
          `  ${match.sessionId} | ${match.role} | ${match.timestamp} | ${match.preview}`
      )
    ].join("\n");
  }

  async cloneSession(
    sourceSessionId: string,
    targetSessionId?: string
  ): Promise<{ sourceSessionId: string; targetSessionId: string; messageCount: number } | null> {
    const inspection = await this.inspectSession(sourceSessionId);
    if (!inspection) {
      return null;
    }

    const replaySessionId =
      targetSessionId ?? `replay-${sourceSessionId.slice(0, 8)}-${randomUUID().slice(0, 6)}`;
    await this.sessionStore.save(replaySessionId, inspection.messages);
    return {
      sourceSessionId,
      targetSessionId: replaySessionId,
      messageCount: inspection.messages.length
    };
  }
}
