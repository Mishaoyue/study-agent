import type { ToolDefinition } from "../types.js";
import type {
  TaskRepresentation,
  TransferDecision,
  ExecutionFeedback,
  ToolSchemaSnapshot,
  ErrorLayer
} from "./types.js";
import { ExperienceStore } from "./ExperienceStore.js";
import { TransferEngine } from "./TransferEngine.js";
import { RepairEngine, type RepairResult } from "./RepairEngine.js";

/**
 * ExperienceManager — facade that wires ExperienceStore, TransferEngine
 * and RepairEngine together and provides the integration API for the Agent.
 *
 * Lifecycle per task:
 *   1. Agent calls `prepareTransfer(taskGoal, tools, workspaceTags)`
 *      → returns TransferDecision (or null)
 *   2. Agent executes the task (using skill/tool plan from decision)
 *   3. Agent calls `reportOutcome(feedback)`
 *      → if failure: RepairEngine localizes and repairs
 *      → ExperienceStore updates weights and writes back
 */

export class ExperienceManager {
  readonly store: ExperienceStore;
  private readonly transfer: TransferEngine;
  private readonly repair: RepairEngine;

  /** The most recent transfer decision (for the current task). */
  private currentDecision: TransferDecision | null = null;

  constructor(configDir: string) {
    this.store = new ExperienceStore(configDir);
    this.transfer = new TransferEngine(this.store);
    this.repair = new RepairEngine(this.store);
  }

  async init(): Promise<void> {
    await this.store.init();
  }

  // =========================================================================
  // Step 1: Prepare transfer for a new task
  // =========================================================================

  prepareTransfer(input: {
    taskGoal: string;
    tools: ToolDefinition[];
    workspaceTags: string[];
    constraints?: string[];
  }): TransferDecision | null {
    const task = this.buildTaskRepresentation(input);
    this.currentDecision = this.transfer.decide(task);
    return this.currentDecision;
  }

  /**
   * Build a system prompt addendum from the transfer decision.
   * This gets injected into the Agent's system prompt so the model
   * knows about transferred experience.
   */
  buildTransferPrompt(decision: TransferDecision): string {
    const parts: string[] = [
      "# Experience Transfer Active",
      `Matched experience: ${decision.experienceId} (score: ${decision.matchScore.toFixed(2)}, risk: ${decision.riskScore.toFixed(2)})`,
    ];

    const layerNames: Record<string, string> = {
      representation: "Context/Workspace",
      skill: "Skill Selection",
      tool: "Tool Execution",
      reflection: "Failure Avoidance"
    };

    for (const [layer, status] of Object.entries(decision.layers)) {
      if (status !== "none") {
        parts.push(`  ${layerNames[layer] ?? layer}: ${status} transfer`);
      }
    }

    if (decision.skillPlan.length > 0) {
      parts.push(`\nRecommended skill order: ${decision.skillPlan.join(" → ")}`);
    }

    if (decision.toolPlan.length > 0) {
      parts.push("\nRecommended tool plan:");
      for (const step of decision.toolPlan) {
        const params = Object.keys(step.params).length > 0
          ? ` (params: ${JSON.stringify(step.params)})`
          : "";
        const fallback = step.fallback ? ` [fallback: ${step.fallback}]` : "";
        parts.push(`  → ${step.toolName}${params}${fallback}`);
      }
    }

    if (decision.avoidanceRules.length > 0) {
      parts.push("\nFailure avoidance rules (from past experience):");
      for (const rule of decision.avoidanceRules) {
        parts.push(`  ⚠ ${rule}`);
      }
    }

    return parts.join("\n");
  }

  // =========================================================================
  // Step 2: Report outcome after task execution
  // =========================================================================

  reportOutcome(feedback: ExecutionFeedback): {
    repairResult?: RepairResult;
    newExperience: boolean;
  } {
    let repairResult: RepairResult | undefined;

    if (!feedback.success) {
      // Localize failure and apply layer-specific repair
      repairResult = this.repair.repair(feedback, this.currentDecision);
    }

    // Write back to experience store (weight update + new unit)
    this.repair.writeBack(feedback, this.currentDecision, repairResult);

    return {
      repairResult,
      newExperience: true
    };
  }

  // =========================================================================
  // Explain current decision
  // =========================================================================

  explainCurrentDecision(): string {
    if (!this.currentDecision) return "No active transfer decision.";
    return this.transfer.explain(this.currentDecision);
  }

  getCurrentDecision(): TransferDecision | null {
    return this.currentDecision;
  }

  // =========================================================================
  // Persistence
  // =========================================================================

  async save(): Promise<void> {
    await this.store.save();
  }

  formatSummary(): string {
    return this.store.formatSummary();
  }

  // =========================================================================
  // Private helpers
  // =========================================================================

  private buildTaskRepresentation(input: {
    taskGoal: string;
    tools: ToolDefinition[];
    workspaceTags: string[];
    constraints?: string[];
  }): TaskRepresentation {
    // Extract goal features (simple keyword extraction)
    const goalFeatures = input.taskGoal
      .toLowerCase()
      .split(/[\s,;.!?]+/)
      .filter(w => w.length > 3)
      .slice(0, 20);

    // Build tool schemas from available tools
    const toolSchemas: ToolSchemaSnapshot[] = input.tools.map(t => ({
      toolName: t.name,
      requiredFields: t.inputSchema?.required ?? [],
      optionalFields: [],
      fieldTypes: {}
    }));

    return {
      taskId: `task_${Date.now()}`,
      goalDescription: input.taskGoal,
      goalFeatures,
      workspaceTags: input.workspaceTags,
      candidateSkills: [], // populated if skill system is active
      candidateTools: input.tools.map(t => t.name),
      toolSchemas,
      constraints: input.constraints ?? []
    };
  }
}
