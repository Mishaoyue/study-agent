/**
 * Tracks token usage and estimated cost across model API calls.
 */

export type UsageRecord = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
  timestamp: string;
  model?: string;
};

export type UsageSummary = {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCost: number;
  callCount: number;
  records: UsageRecord[];
};

// Default pricing per 1M tokens (USD). Can be overridden via constructor.
const DEFAULT_PRICING: Record<string, { input: number; output: number }> = {
  "gpt-4.1": { input: 2.0, output: 8.0 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, output: 0.4 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "claude-sonnet-4-20250514": { input: 3.0, output: 15.0 },
  "claude-opus-4-20250514": { input: 15.0, output: 75.0 },
  "claude-haiku-4-20250506": { input: 0.8, output: 4.0 },
  default: { input: 1.0, output: 3.0 }
};

export class CostTracker {
  private readonly records: UsageRecord[] = [];
  private readonly pricing: Record<string, { input: number; output: number }>;

  constructor(
    pricing?: Record<string, { input: number; output: number }>
  ) {
    this.pricing = pricing ?? DEFAULT_PRICING;
  }

  /**
   * Record a model API call's token usage.
   */
  record(input: {
    promptTokens: number;
    completionTokens: number;
    model?: string;
  }): UsageRecord {
    const model = input.model ?? "default";
    const rates = this.pricing[model] ?? this.pricing.default ?? { input: 1.0, output: 3.0 };

    const estimatedCost =
      (input.promptTokens / 1_000_000) * rates.input +
      (input.completionTokens / 1_000_000) * rates.output;

    const record: UsageRecord = {
      promptTokens: input.promptTokens,
      completionTokens: input.completionTokens,
      totalTokens: input.promptTokens + input.completionTokens,
      estimatedCost,
      timestamp: new Date().toISOString(),
      model: input.model
    };

    this.records.push(record);
    return record;
  }

  /**
   * Estimate tokens from text (heuristic: ~4 chars per token).
   * Use this when the API does not return usage info.
   */
  estimateAndRecord(input: {
    promptText: string;
    completionText: string;
    model?: string;
  }): UsageRecord {
    return this.record({
      promptTokens: Math.ceil(input.promptText.length / 4),
      completionTokens: Math.ceil(input.completionText.length / 4),
      model: input.model
    });
  }

  /**
   * Get a summary of all usage so far.
   */
  getSummary(): UsageSummary {
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalCost = 0;

    for (const record of this.records) {
      totalPromptTokens += record.promptTokens;
      totalCompletionTokens += record.completionTokens;
      totalCost += record.estimatedCost;
    }

    return {
      totalPromptTokens,
      totalCompletionTokens,
      totalTokens: totalPromptTokens + totalCompletionTokens,
      totalCost,
      callCount: this.records.length,
      records: [...this.records]
    };
  }

  /**
   * Format summary as a human-readable string.
   */
  formatSummary(): string {
    const s = this.getSummary();
    if (s.callCount === 0) {
      return "No API calls recorded.";
    }

    return [
      `API calls: ${s.callCount}`,
      `Tokens: ${s.totalPromptTokens.toLocaleString()} in / ${s.totalCompletionTokens.toLocaleString()} out / ${s.totalTokens.toLocaleString()} total`,
      `Estimated cost: $${s.totalCost.toFixed(4)}`
    ].join("\n");
  }
}
