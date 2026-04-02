import type { ChatMessage } from "../types.js";

/**
 * Estimates token count: ~4 characters per token (conservative).
 */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function totalTokens(messages: ChatMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += 4 + estimateTokens(m.content); // 4 tokens overhead per message
  }
  return total;
}

// ---------------------------------------------------------------------------
// Six-layer context compression pipeline
//
// Mirrors Claude Code's multi-path compression flow:
//   L1: Tool result trimming
//   L2: History boundary truncation
//   L3: Incremental dedup cleanup
//   L4: Large block folding
//   L5: Summary compression
//   L6: Emergency discard
// ---------------------------------------------------------------------------

export class ContextCompressor {
  private readonly maxTokens: number;
  private readonly tailKeep: number;

  /** Max characters for a single tool result before trimming (L1). */
  private readonly toolResultMaxChars: number;

  /** Threshold below which large-block folding kicks in (L4). */
  private readonly foldThresholdChars: number;

  constructor(options?: {
    maxTokens?: number;
    tailKeep?: number;
    toolResultMaxChars?: number;
    foldThresholdChars?: number;
  }) {
    this.maxTokens = options?.maxTokens ?? 100_000;
    this.tailKeep = options?.tailKeep ?? 20;
    this.toolResultMaxChars = options?.toolResultMaxChars ?? 8_000;
    this.foldThresholdChars = options?.foldThresholdChars ?? 3_000;
  }

  shouldCompress(messages: ChatMessage[]): boolean {
    return totalTokens(messages) > this.maxTokens;
  }

  /**
   * Run the full six-layer compression pipeline.
   * Each layer only runs if the previous layers haven't brought
   * the context under the limit.
   */
  compress(messages: ChatMessage[]): ChatMessage[] {
    let result = [...messages];

    // L1 — Tool result trimming
    result = this.layer1_trimToolResults(result);
    if (totalTokens(result) <= this.maxTokens) return result;

    // L2 — History boundary truncation
    result = this.layer2_truncateOldHistory(result);
    if (totalTokens(result) <= this.maxTokens) return result;

    // L3 — Incremental dedup cleanup
    result = this.layer3_dedup(result);
    if (totalTokens(result) <= this.maxTokens) return result;

    // L4 — Large block folding
    result = this.layer4_foldLargeBlocks(result);
    if (totalTokens(result) <= this.maxTokens) return result;

    // L5 — Summary compression
    result = this.layer5_summarize(result);
    if (totalTokens(result) <= this.maxTokens) return result;

    // L6 — Emergency discard
    result = this.layer6_emergencyDiscard(result);
    return result;
  }

  // =========================================================================
  // L1: Tool result trimming
  // Truncate individual tool results that are excessively long.
  // =========================================================================
  private layer1_trimToolResults(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => {
      if (m.role !== "tool") return m;
      if (m.content.length <= this.toolResultMaxChars) return m;

      const truncated =
        m.content.slice(0, this.toolResultMaxChars) +
        `\n\n[... truncated ${m.content.length - this.toolResultMaxChars} characters]`;
      return { ...m, content: truncated };
    });
  }

  // =========================================================================
  // L2: History boundary truncation
  // Remove the oldest non-system messages while keeping the tail.
  // =========================================================================
  private layer2_truncateOldHistory(messages: ChatMessage[]): ChatMessage[] {
    const system = messages[0]?.role === "system" ? messages[0] : undefined;
    const startIdx = system ? 1 : 0;

    // Keep only the last tailKeep * 2 messages (generous cut)
    const keepCount = this.tailKeep * 2;
    if (messages.length - startIdx <= keepCount) return messages;

    const tail = messages.slice(-keepCount);
    const droppedCount = messages.length - startIdx - keepCount;

    const notice: ChatMessage = {
      role: "system",
      content: `[Context truncated: ${droppedCount} older messages removed to fit context window]`,
      timestamp: new Date().toISOString()
    };

    const result: ChatMessage[] = [];
    if (system) result.push(system);
    result.push(notice);
    result.push(...tail);
    return result;
  }

  // =========================================================================
  // L3: Incremental dedup cleanup
  // Remove consecutive duplicate tool results (e.g. repeated file reads).
  // =========================================================================
  private layer3_dedup(messages: ChatMessage[]): ChatMessage[] {
    const result: ChatMessage[] = [];
    let lastToolContent = "";

    for (const m of messages) {
      if (m.role === "tool") {
        // Skip if identical to the previous tool output
        if (m.content === lastToolContent && m.content.length > 100) {
          result.push({
            ...m,
            content: `[duplicate of previous ${m.name ?? "tool"} output, omitted]`
          });
          continue;
        }
        lastToolContent = m.content;
      }
      result.push(m);
    }

    return result;
  }

  // =========================================================================
  // L4: Large block folding
  // Collapse large code blocks, logs, and stack traces in tool results.
  // =========================================================================
  private layer4_foldLargeBlocks(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => {
      if (m.role !== "tool" && m.role !== "assistant") return m;
      if (m.content.length < this.foldThresholdChars) return m;

      const folded = this.foldContent(m.content);
      if (folded.length < m.content.length) {
        return { ...m, content: folded };
      }
      return m;
    });
  }

  private foldContent(text: string): string {
    let result = text;

    // Fold code blocks longer than 40 lines
    result = result.replace(
      /```[\s\S]{1,}?```/g,
      (match) => {
        const lines = match.split("\n");
        if (lines.length <= 40) return match;
        const lang = lines[0].replace("```", "").trim();
        const head = lines.slice(0, 10).join("\n");
        const tail = lines.slice(-5).join("\n");
        return `${head}\n[... ${lines.length - 15} lines folded]\n${tail}`;
      }
    );

    // Fold repeated similar lines (e.g. log output)
    const lines = result.split("\n");
    if (lines.length > 80) {
      const folded: string[] = [];
      let repeatCount = 0;
      let lastLine = "";

      for (const line of lines) {
        // Consider lines "similar" if they share the same prefix (first 30 chars)
        const prefix = line.slice(0, 30);
        const lastPrefix = lastLine.slice(0, 30);

        if (prefix === lastPrefix && prefix.length > 10) {
          repeatCount++;
          if (repeatCount > 3 && repeatCount % 10 !== 0) continue;
        } else {
          if (repeatCount > 3) {
            folded.push(`[... ${repeatCount - 3} similar lines folded]`);
          }
          repeatCount = 0;
        }
        folded.push(line);
        lastLine = line;
      }

      if (repeatCount > 3) {
        folded.push(`[... ${repeatCount - 3} similar lines folded]`);
      }

      result = folded.join("\n");
    }

    return result;
  }

  // =========================================================================
  // L5: Summary compression
  // Replace the middle section of conversation with a text summary.
  // =========================================================================
  private layer5_summarize(messages: ChatMessage[]): ChatMessage[] {
    const system = messages[0]?.role === "system" ? messages[0] : undefined;
    const startIdx = system ? 1 : 0;

    // Skip any existing compression notices
    let contentStart = startIdx;
    while (
      contentStart < messages.length &&
      messages[contentStart].role === "system" &&
      messages[contentStart].content.startsWith("[Context")
    ) {
      contentStart++;
    }

    const tailStart = Math.max(contentStart, messages.length - this.tailKeep);
    const oldMessages = messages.slice(contentStart, tailStart);
    const tailMessages = messages.slice(tailStart);

    if (oldMessages.length === 0) return messages;

    const summary = this.buildSummary(oldMessages);
    const summaryMessage: ChatMessage = {
      role: "system",
      content: `[Context compressed] Summary of ${oldMessages.length} earlier messages:\n${summary}`,
      timestamp: new Date().toISOString()
    };

    const result: ChatMessage[] = [];
    if (system) result.push(system);
    result.push(summaryMessage);
    result.push(...tailMessages);
    return result;
  }

  private buildSummary(messages: ChatMessage[]): string {
    const parts: string[] = [];
    let toolNames: string[] = [];

    for (const m of messages) {
      if (m.role === "user") {
        if (toolNames.length > 0) {
          parts.push(`Tools used: ${toolNames.join(", ")}`);
          toolNames = [];
        }
        const preview =
          m.content.length > 200
            ? m.content.slice(0, 200) + "..."
            : m.content;
        parts.push(`User: ${preview}`);
      } else if (m.role === "assistant") {
        const preview =
          m.content.length > 200
            ? m.content.slice(0, 200) + "..."
            : m.content;
        parts.push(`Assistant: ${preview}`);
      } else if (m.role === "tool") {
        toolNames.push(m.name ?? "tool");
      }
    }

    if (toolNames.length > 0) {
      parts.push(`Tools used: ${toolNames.join(", ")}`);
    }

    return parts.join("\n");
  }

  // =========================================================================
  // L6: Emergency discard
  // Last resort — keep only system + last N messages.
  // =========================================================================
  private layer6_emergencyDiscard(messages: ChatMessage[]): ChatMessage[] {
    const system = messages[0]?.role === "system" ? messages[0] : undefined;
    const emergencyKeep = Math.min(this.tailKeep, 10);
    const tail = messages.slice(-emergencyKeep);

    const notice: ChatMessage = {
      role: "system",
      content: `[Emergency context compression: only the last ${emergencyKeep} messages preserved]`,
      timestamp: new Date().toISOString()
    };

    const result: ChatMessage[] = [];
    if (system) result.push(system);
    result.push(notice);
    result.push(...tail);
    return result;
  }
}
