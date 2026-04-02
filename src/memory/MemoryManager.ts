import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ChatMessage } from "../types.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MemoryEntry = {
  id: string;
  content: string;
  source: "auto" | "session" | "dream" | "user";
  createdAt: string;
  sessionId?: string;
  tags?: string[];
};

type MemoryIndex = {
  entries: MemoryEntry[];
  lastDreamAt?: string;
  sessionCount: number;
};

// ---------------------------------------------------------------------------
// Three-layer memory system
//
// L1 — Auto Memory Extraction:
//   After each conversation turn, extract key insights (decisions, preferences,
//   facts learned) from the latest exchange.
//
// L2 — Session Memory:
//   When a session ends (or token threshold reached), extract session-level
//   notes summarizing what was accomplished.
//
// L3 — Auto Dream:
//   Periodically (every N sessions), consolidate and deduplicate memories
//   across sessions — removing stale entries and merging related ones.
// ---------------------------------------------------------------------------

export class MemoryManager {
  private readonly baseDir: string;
  private readonly indexPath: string;
  private index: MemoryIndex = { entries: [], sessionCount: 0 };

  /** Sessions between dream cycles. */
  private readonly dreamInterval: number;

  /** Max conversation characters before triggering session memory extraction. */
  private readonly sessionMemoryThreshold: number;

  constructor(
    baseDir: string,
    options?: {
      dreamInterval?: number;
      sessionMemoryThreshold?: number;
    }
  ) {
    this.baseDir = baseDir;
    this.indexPath = join(baseDir, "memory-index.json");
    this.dreamInterval = options?.dreamInterval ?? 5;
    this.sessionMemoryThreshold = options?.sessionMemoryThreshold ?? 50_000;
  }

  async init(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    try {
      const content = await readFile(this.indexPath, "utf8");
      this.index = JSON.parse(content) as MemoryIndex;
    } catch {
      this.index = { entries: [], sessionCount: 0 };
    }
  }

  // =========================================================================
  // L1 — Auto Memory Extraction
  // =========================================================================

  /**
   * Extract insights from the latest conversation exchange.
   * Call this after each agent turn.
   */
  async extractFromTurn(
    userMessage: string,
    assistantMessage: string,
    toolResults: string[]
  ): Promise<MemoryEntry[]> {
    const extracted: MemoryEntry[] = [];

    // Extract decisions and preferences
    const decisions = this.extractDecisions(userMessage, assistantMessage);
    for (const d of decisions) {
      const entry: MemoryEntry = {
        id: this.generateId(),
        content: d,
        source: "auto",
        createdAt: new Date().toISOString(),
        tags: ["decision"]
      };
      extracted.push(entry);
      this.index.entries.push(entry);
    }

    // Extract file/path references that were important
    const paths = this.extractKeyPaths(toolResults);
    if (paths.length > 0) {
      const entry: MemoryEntry = {
        id: this.generateId(),
        content: `Key files referenced: ${paths.join(", ")}`,
        source: "auto",
        createdAt: new Date().toISOString(),
        tags: ["files"]
      };
      extracted.push(entry);
      this.index.entries.push(entry);
    }

    if (extracted.length > 0) {
      await this.persist();
    }
    return extracted;
  }

  // =========================================================================
  // L2 — Session Memory
  // =========================================================================

  /**
   * Extract session-level summary when a session ends or threshold is reached.
   */
  async extractSessionMemory(
    sessionId: string,
    messages: ChatMessage[]
  ): Promise<MemoryEntry | null> {
    const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    if (totalChars < this.sessionMemoryThreshold && messages.length < 30) {
      return null;
    }

    const summary = this.buildSessionSummary(messages);
    const entry: MemoryEntry = {
      id: this.generateId(),
      content: summary,
      source: "session",
      createdAt: new Date().toISOString(),
      sessionId,
      tags: ["session-summary"]
    };

    this.index.entries.push(entry);
    this.index.sessionCount++;
    await this.persist();

    // Check if dream should trigger
    if (this.index.sessionCount % this.dreamInterval === 0) {
      await this.dream();
    }

    return entry;
  }

  // =========================================================================
  // L3 — Auto Dream (cross-session consolidation)
  // =========================================================================

  /**
   * Consolidate memories across sessions: deduplicate, merge related,
   * remove stale entries.
   */
  async dream(): Promise<{ merged: number; removed: number }> {
    const before = this.index.entries.length;

    // Step 1: Remove exact duplicates
    const seen = new Set<string>();
    this.index.entries = this.index.entries.filter((e) => {
      const normalized = e.content.toLowerCase().trim();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });

    // Step 2: Merge similar entries (same tags, overlapping content)
    this.index.entries = this.mergeSimilar(this.index.entries);

    // Step 3: Remove stale file references (older than 30 days)
    const thirtyDaysAgo = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000
    ).toISOString();
    this.index.entries = this.index.entries.filter((e) => {
      if (e.tags?.includes("files") && e.createdAt < thirtyDaysAgo) {
        return false;
      }
      return true;
    });

    // Step 4: Cap total memory entries
    const maxEntries = 200;
    if (this.index.entries.length > maxEntries) {
      // Keep the most recent, prioritizing session and decision entries
      this.index.entries.sort((a, b) => {
        // session > decision > auto > files
        const priority = (e: MemoryEntry) =>
          e.source === "dream" ? 4 :
          e.source === "session" ? 3 :
          e.tags?.includes("decision") ? 2 : 1;
        const pd = priority(b) - priority(a);
        if (pd !== 0) return pd;
        return b.createdAt.localeCompare(a.createdAt);
      });
      this.index.entries = this.index.entries.slice(0, maxEntries);
    }

    this.index.lastDreamAt = new Date().toISOString();
    await this.persist();

    const removed = before - this.index.entries.length;
    return { merged: 0, removed };
  }

  // =========================================================================
  // Public API
  // =========================================================================

  /**
   * Get all memories, optionally filtered by tag.
   */
  getMemories(tag?: string): MemoryEntry[] {
    if (!tag) return [...this.index.entries];
    return this.index.entries.filter((e) => e.tags?.includes(tag));
  }

  /**
   * Search memories by keyword.
   */
  search(query: string): MemoryEntry[] {
    const lower = query.toLowerCase();
    return this.index.entries.filter((e) =>
      e.content.toLowerCase().includes(lower)
    );
  }

  /**
   * Build a prompt section with relevant memories for the current context.
   */
  buildMemoryPrompt(currentContext?: string): string {
    if (this.index.entries.length === 0) return "";

    // Prioritize session summaries and decisions
    const relevant = this.index.entries
      .filter((e) => e.source === "session" || e.source === "dream" || e.tags?.includes("decision"))
      .slice(-20);

    if (relevant.length === 0) return "";

    const lines = relevant.map(
      (e) => `- [${e.source}] ${e.content}`
    );

    return [
      "# Remembered Context",
      "The following insights were extracted from previous sessions:",
      ...lines
    ].join("\n");
  }

  /**
   * Manually add a memory entry.
   */
  async addManual(content: string, tags?: string[]): Promise<MemoryEntry> {
    const entry: MemoryEntry = {
      id: this.generateId(),
      content,
      source: "user",
      createdAt: new Date().toISOString(),
      tags
    };
    this.index.entries.push(entry);
    await this.persist();
    return entry;
  }

  /**
   * Format a human-readable summary.
   */
  formatSummary(): string {
    const bySource = { auto: 0, session: 0, dream: 0, user: 0 };
    for (const e of this.index.entries) {
      bySource[e.source] = (bySource[e.source] ?? 0) + 1;
    }

    return [
      `Memories: ${this.index.entries.length} total`,
      `  auto: ${bySource.auto}, session: ${bySource.session}, dream: ${bySource.dream}, user: ${bySource.user}`,
      `Sessions: ${this.index.sessionCount}`,
      this.index.lastDreamAt
        ? `Last dream: ${this.index.lastDreamAt}`
        : "No dream cycles yet"
    ].join("\n");
  }

  // =========================================================================
  // Private helpers
  // =========================================================================

  private extractDecisions(user: string, assistant: string): string[] {
    const decisions: string[] = [];
    const combined = `${user}\n${assistant}`.toLowerCase();

    // Detect explicit preferences
    if (
      combined.includes("don't") ||
      combined.includes("prefer") ||
      combined.includes("always") ||
      combined.includes("never") ||
      combined.includes("instead of")
    ) {
      // Extract the sentence containing the preference
      const sentences = assistant.split(/[.!?\n]+/).filter(Boolean);
      for (const s of sentences) {
        const lower = s.toLowerCase();
        if (
          lower.includes("prefer") ||
          lower.includes("always") ||
          lower.includes("never") ||
          lower.includes("instead of") ||
          lower.includes("should")
        ) {
          if (s.trim().length > 10 && s.trim().length < 300) {
            decisions.push(s.trim());
          }
        }
      }
    }

    return decisions.slice(0, 3); // Max 3 per turn
  }

  private extractKeyPaths(toolResults: string[]): string[] {
    const paths = new Set<string>();
    const pathPattern = /(?:\/[\w.-]+){2,}/g;

    for (const result of toolResults) {
      const matches = result.match(pathPattern);
      if (matches) {
        for (const m of matches.slice(0, 5)) {
          paths.add(m);
        }
      }
    }

    return Array.from(paths).slice(0, 10);
  }

  private buildSessionSummary(messages: ChatMessage[]): string {
    const userMessages = messages.filter((m) => m.role === "user");
    const toolMessages = messages.filter((m) => m.role === "tool");
    const toolNames = new Set(toolMessages.map((m) => m.name).filter(Boolean));

    const topics = userMessages
      .slice(0, 5)
      .map((m) =>
        m.content.length > 100 ? m.content.slice(0, 100) + "..." : m.content
      );

    return [
      `Session with ${messages.length} messages.`,
      `Topics: ${topics.join("; ")}`,
      `Tools used: ${Array.from(toolNames).join(", ") || "none"}`
    ].join(" ");
  }

  private mergeSimilar(entries: MemoryEntry[]): MemoryEntry[] {
    // Simple similarity: entries with 80%+ word overlap
    const result: MemoryEntry[] = [];
    const merged = new Set<number>();

    for (let i = 0; i < entries.length; i++) {
      if (merged.has(i)) continue;

      let best = entries[i];
      const wordsI = new Set(best.content.toLowerCase().split(/\s+/));

      for (let j = i + 1; j < entries.length; j++) {
        if (merged.has(j)) continue;
        if (entries[j].source !== best.source) continue;

        const wordsJ = new Set(entries[j].content.toLowerCase().split(/\s+/));
        const intersection = [...wordsI].filter((w) => wordsJ.has(w));
        const overlap = intersection.length / Math.min(wordsI.size, wordsJ.size);

        if (overlap > 0.8) {
          // Keep the longer / more recent one
          if (entries[j].content.length > best.content.length) {
            best = entries[j];
          }
          merged.add(j);
        }
      }

      result.push(best);
    }

    return result;
  }

  private generateId(): string {
    return `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private async persist(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    await writeFile(this.indexPath, JSON.stringify(this.index, null, 2), "utf8");
  }
}
