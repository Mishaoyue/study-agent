import type {
  TaskRepresentation,
  TransferDecision,
  MatchScores,
  ExperienceUnit,
  LayerTransferStatus
} from "./types.js";
import type { ExperienceStore } from "./ExperienceStore.js";

/**
 * TransferEngine — implements patent steps S3 and S4.
 *
 * Given a structured task representation, retrieves candidate experience
 * units, computes multi-dimensional match scores, and produces a layered
 * transfer decision (representation / skill / tool / reflection).
 */

type TransferThresholds = {
  /** MatchScore above this → full transfer allowed. */
  fullTransfer: number;
  /** MatchScore above this but below fullTransfer → partial transfer. */
  partialTransfer: number;
  /** RiskScore above this → block transfer regardless of match. */
  riskBlock: number;

  // Per-layer thresholds
  skillGraphMinSim: number;
  toolSchemaMinSim: number;
  workspaceMinSim: number;
  reflectionMinSuccessRate: number;
};

const DEFAULT_THRESHOLDS: TransferThresholds = {
  fullTransfer: 0.65,
  partialTransfer: 0.35,
  riskBlock: 0.7,
  skillGraphMinSim: 0.4,
  toolSchemaMinSim: 0.5,
  workspaceMinSim: 0.3,
  reflectionMinSuccessRate: 0.5
};

export class TransferEngine {
  private readonly store: ExperienceStore;
  private readonly thresholds: TransferThresholds;

  constructor(store: ExperienceStore, thresholds?: Partial<TransferThresholds>) {
    this.store = store;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  }

  /**
   * Main entry: decide whether and how to transfer experience for a task.
   * Returns null if no suitable experience found.
   */
  decide(task: TaskRepresentation): TransferDecision | null {
    const candidates = this.store.retrieve(task, 5);
    if (candidates.length === 0) return null;

    const best = candidates[0];
    const { unit, scores } = best;

    // Gate: risk too high → block
    if (scores.riskScore > this.thresholds.riskBlock) return null;

    // Gate: match too low → no transfer
    if (scores.overall < this.thresholds.partialTransfer) return null;

    // Determine per-layer transfer status
    const layers = this.decideLayers(scores, unit);

    // Build execution plans from the transferred layers
    const skillPlan = this.buildSkillPlan(unit, layers.skill);
    const toolPlan = this.buildToolPlan(unit, layers.tool);
    const avoidanceRules = this.buildAvoidanceRules(unit, layers.reflection);

    return {
      experienceId: unit.id,
      matchScore: scores.overall,
      riskScore: scores.riskScore,
      layers,
      skillPlan,
      toolPlan,
      avoidanceRules
    };
  }

  /**
   * Generate a human-readable explanation of a transfer decision.
   */
  explain(decision: TransferDecision): string {
    const lines: string[] = [
      `Experience: ${decision.experienceId}`,
      `Match: ${decision.matchScore.toFixed(3)}, Risk: ${decision.riskScore.toFixed(3)}`,
      `Layers:`
    ];
    for (const [layer, status] of Object.entries(decision.layers)) {
      lines.push(`  ${layer}: ${status}`);
    }
    if (decision.skillPlan.length > 0) {
      lines.push(`Skill plan: ${decision.skillPlan.join(" → ")}`);
    }
    if (decision.toolPlan.length > 0) {
      lines.push(`Tool plan: ${decision.toolPlan.map(t => t.toolName).join(" → ")}`);
    }
    if (decision.avoidanceRules.length > 0) {
      lines.push(`Avoidance rules: ${decision.avoidanceRules.length}`);
    }
    return lines.join("\n");
  }

  // =========================================================================
  // S4: Per-layer decision logic (patent core innovation)
  // =========================================================================

  private decideLayers(
    scores: MatchScores,
    unit: ExperienceUnit
  ): TransferDecision["layers"] {
    const t = this.thresholds;
    const isFullMatch = scores.overall >= t.fullTransfer;

    // --- Representation layer ---
    // Transfer workspace tags and context if workspace similarity is good
    const representation: LayerTransferStatus =
      scores.workspaceSim >= t.workspaceMinSim
        ? (isFullMatch ? "full" : "partial")
        : "none";

    // --- Skill layer ---
    // Transfer skill graph if skill similarity + tool schema both acceptable
    let skill: LayerTransferStatus = "none";
    if (scores.skillGraphSim >= t.skillGraphMinSim && scores.toolSchemaSim >= t.toolSchemaMinSim) {
      skill = isFullMatch ? "full" : "partial";
    } else if (scores.skillGraphSim >= t.skillGraphMinSim) {
      // Skill graph matches but tool schema diverged → partial (skill ordering only)
      skill = "partial";
    }

    // Check if any skill has high failure rate in this unit → downgrade
    if (unit.failCount > 3 && unit.failCount > unit.successCount) {
      skill = skill === "full" ? "partial" : "none";
    }

    // --- Tool layer ---
    // Transfer tool graph + params if tool schema is compatible
    let tool: LayerTransferStatus = "none";
    if (scores.toolSchemaSim >= t.toolSchemaMinSim && scores.toolGraphSim >= t.skillGraphMinSim) {
      tool = isFullMatch ? "full" : "partial";
    } else if (scores.toolGraphSim >= t.skillGraphMinSim) {
      // Graph structure matches but schema diverged → transfer ordering only, not params
      tool = "partial";
    }

    // --- Reflection layer ---
    // Always attempt to transfer failure avoidance rules if they exist and have good success rate
    let reflection: LayerTransferStatus = "none";
    const successfulRepairs = unit.repairRecords.filter(r => r.repairSucceeded);
    if (successfulRepairs.length > 0) {
      const repairSuccessRate = successfulRepairs.length / unit.repairRecords.length;
      if (repairSuccessRate >= t.reflectionMinSuccessRate) {
        reflection = "full";
      } else {
        reflection = "partial";
      }
    }

    // Special case: if tool schema diverged significantly but workspace matches,
    // transfer only representation + reflection (patent S4 rule)
    if (scores.toolSchemaSim < t.toolSchemaMinSim && scores.workspaceSim >= t.workspaceMinSim) {
      return { representation: "full", skill: "none", tool: "none", reflection };
    }

    return { representation, skill, tool, reflection };
  }

  // =========================================================================
  // Execution plan builders
  // =========================================================================

  private buildSkillPlan(unit: ExperienceUnit, status: LayerTransferStatus): string[] {
    if (status === "none") return [];
    return unit.skillGraph.map(n => n.skillName);
  }

  private buildToolPlan(
    unit: ExperienceUnit,
    status: LayerTransferStatus
  ): TransferDecision["toolPlan"] {
    if (status === "none") return [];

    return unit.toolGraph.map(node => ({
      toolName: node.toolName,
      params: status === "full" ? (node.paramSnapshot ?? {}) : {},
      fallback: node.fallbackTool
    }));
  }

  private buildAvoidanceRules(unit: ExperienceUnit, status: LayerTransferStatus): string[] {
    if (status === "none") return [];

    const rules: string[] = [];
    for (const repair of unit.repairRecords) {
      if (repair.repairSucceeded) {
        rules.push(
          `[${repair.errorLayer}] Avoid: ${repair.failureType} — Fix: ${repair.repairAction}`
        );
      }
    }

    if (status === "partial") {
      return rules.slice(0, 3); // limit partial transfer
    }
    return rules;
  }
}
