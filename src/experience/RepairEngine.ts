import { randomUUID } from "node:crypto";
import type {
  ErrorLayer,
  ExecutionFeedback,
  ExperienceUnit,
  RepairRecord,
  TransferDecision
} from "./types.js";
import type { ExperienceStore } from "./ExperienceStore.js";

/**
 * RepairEngine — implements patent steps S6 and S7.
 *
 * After a task execution fails:
 *   1. Bottom-up fault localization: tool → skill → representation → reflection
 *   2. Layer-specific repair: only update the faulty layer
 *   3. Weight update + experience write-back
 */

export type RepairResult = {
  errorLayer: ErrorLayer;
  failureType: string;
  repairAction: string;
  repairApplied: boolean;
};

export class RepairEngine {
  private readonly store: ExperienceStore;

  constructor(store: ExperienceStore) {
    this.store = store;
  }

  // =========================================================================
  // S6: Bottom-up fault localization
  // =========================================================================

  locateFailure(feedback: ExecutionFeedback): { layer: ErrorLayer; failureType: string; detail: string } {
    // Priority: tool → skill → representation → reflection

    // L1: Check tool layer — look for explicit tool errors
    const toolFailure = this.checkToolLayer(feedback);
    if (toolFailure) return toolFailure;

    // L2: Check skill layer — skill ordering or selection issues
    const skillFailure = this.checkSkillLayer(feedback);
    if (skillFailure) return skillFailure;

    // L3: Check representation layer — workspace constraint conflicts
    const repFailure = this.checkRepresentationLayer(feedback);
    if (repFailure) return repFailure;

    // L4: Reflection layer — known failure pattern not avoided
    const reflectionFailure = this.checkReflectionLayer(feedback);
    if (reflectionFailure) return reflectionFailure;

    // Fallback: unknown failure at tool layer
    return {
      layer: "tool",
      failureType: "unknown_tool_error",
      detail: "Could not determine specific failure cause"
    };
  }

  // =========================================================================
  // S7: Layer-specific repair
  // =========================================================================

  repair(
    feedback: ExecutionFeedback,
    decision: TransferDecision | null
  ): RepairResult {
    const fault = this.locateFailure(feedback);
    let repairAction = "";
    let repairApplied = false;

    const unit = decision?.experienceId
      ? this.store.getById(decision.experienceId)
      : undefined;

    switch (fault.layer) {
      case "tool":
        repairAction = this.repairToolLayer(feedback, unit);
        repairApplied = true;
        break;

      case "skill":
        repairAction = this.repairSkillLayer(feedback, unit);
        repairApplied = true;
        break;

      case "representation":
        repairAction = this.repairRepresentationLayer(feedback, unit);
        repairApplied = true;
        break;

      case "reflection":
        repairAction = this.repairReflectionLayer(feedback, unit);
        repairApplied = true;
        break;
    }

    // Record the repair in the experience unit
    if (unit && repairApplied) {
      const record: RepairRecord = {
        id: `repair_${randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        errorLayer: fault.layer,
        failureType: fault.failureType,
        description: fault.detail,
        repairAction,
        repairSucceeded: false // will be updated if retry succeeds
      };
      unit.repairRecords.push(record);
      unit.updatedAt = new Date().toISOString();
    }

    return {
      errorLayer: fault.layer,
      failureType: fault.failureType,
      repairAction,
      repairApplied
    };
  }

  // =========================================================================
  // Experience write-back (S7 second half)
  // =========================================================================

  writeBack(
    feedback: ExecutionFeedback,
    decision: TransferDecision | null,
    repairResult?: RepairResult
  ): void {
    if (decision?.experienceId) {
      // Update weight of the used experience unit
      this.store.updateWeight(decision.experienceId, {
        success: feedback.success,
        repaired: repairResult?.repairApplied ?? false
      });

      // If repair succeeded on retry, mark the repair record
      if (feedback.success && repairResult?.repairApplied) {
        const unit = this.store.getById(decision.experienceId);
        if (unit && unit.repairRecords.length > 0) {
          const lastRepair = unit.repairRecords[unit.repairRecords.length - 1];
          lastRepair.repairSucceeded = true;
        }
      }
    }

    // Encode new experience unit from this execution
    if (feedback.success || feedback.toolSequence.length >= 2) {
      this.store.encodeUnit({
        goalFeatures: [], // caller should populate
        workspaceTags: feedback.workspaceChanges ?? [],
        constraints: [],
        skillSequence: feedback.skillSequence,
        toolSequence: feedback.toolSequence.map(t => ({
          toolName: t.toolName,
          params: t.input
        })),
        toolSchemas: [],
        resultLabel: feedback.success ? "success" : "failure",
        failureLabel: feedback.failureType
      });
    }
  }

  // =========================================================================
  // Layer-specific checks (S6 detail)
  // =========================================================================

  private checkToolLayer(feedback: ExecutionFeedback): { layer: ErrorLayer; failureType: string; detail: string } | null {
    for (const step of feedback.toolSequence) {
      if (!step.result.ok) {
        const content = step.result.content.toLowerCase();

        if (content.includes("missing") && content.includes("field")) {
          return { layer: "tool", failureType: "missing_required_field", detail: `Tool ${step.toolName}: ${step.result.content}` };
        }
        if (content.includes("type") && (content.includes("error") || content.includes("mismatch"))) {
          return { layer: "tool", failureType: "param_type_mismatch", detail: `Tool ${step.toolName}: ${step.result.content}` };
        }
        if (content.includes("timeout")) {
          return { layer: "tool", failureType: "tool_timeout", detail: `Tool ${step.toolName} timed out` };
        }
        if (content.includes("permission") || content.includes("denied") || content.includes("forbidden")) {
          return { layer: "tool", failureType: "permission_denied", detail: `Tool ${step.toolName}: permission error` };
        }
        // Generic tool failure
        return { layer: "tool", failureType: "tool_execution_error", detail: `Tool ${step.toolName}: ${step.result.content.slice(0, 200)}` };
      }
    }
    return null;
  }

  private checkSkillLayer(feedback: ExecutionFeedback): { layer: ErrorLayer; failureType: string; detail: string } | null {
    // Check if skill sequence is suspiciously short (might have picked wrong skill)
    if (feedback.skillSequence.length === 0 && feedback.toolSequence.length > 0) {
      return { layer: "skill", failureType: "skill_selection_missing", detail: "No skills were invoked despite tool calls" };
    }

    // Check for repeated tool calls (possible skill loop)
    const toolCounts = new Map<string, number>();
    for (const step of feedback.toolSequence) {
      toolCounts.set(step.toolName, (toolCounts.get(step.toolName) ?? 0) + 1);
    }
    for (const [tool, count] of toolCounts) {
      if (count >= 4) {
        return { layer: "skill", failureType: "skill_loop_detected", detail: `Tool ${tool} called ${count} times — possible skill orchestration loop` };
      }
    }

    return null;
  }

  private checkRepresentationLayer(feedback: ExecutionFeedback): { layer: ErrorLayer; failureType: string; detail: string } | null {
    // Check workspace changes for constraint violations
    if (feedback.workspaceChanges) {
      for (const change of feedback.workspaceChanges) {
        if (change.includes("conflict") || change.includes("constraint") || change.includes("violation")) {
          return { layer: "representation", failureType: "workspace_constraint_conflict", detail: change };
        }
      }
    }
    return null;
  }

  private checkReflectionLayer(feedback: ExecutionFeedback): { layer: ErrorLayer; failureType: string; detail: string } | null {
    if (!feedback.experienceId) return null;

    const unit = this.store.getById(feedback.experienceId);
    if (!unit) return null;

    // Check if there are known avoidance rules that weren't applied
    const relevantRepairs = unit.repairRecords.filter(r =>
      r.repairSucceeded &&
      feedback.toolSequence.some(t => r.description.includes(t.toolName))
    );

    if (relevantRepairs.length > 0) {
      return {
        layer: "reflection",
        failureType: "known_avoidance_rule_not_applied",
        detail: `${relevantRepairs.length} repair record(s) existed but were not used: ${relevantRepairs[0].repairAction}`
      };
    }

    return null;
  }

  // =========================================================================
  // Layer-specific repairs (S7 detail)
  // =========================================================================

  private repairToolLayer(feedback: ExecutionFeedback, unit?: ExperienceUnit): string {
    const failedTool = feedback.toolSequence.find(t => !t.result.ok);
    if (!failedTool) return "no_repair_needed";

    // Try to identify the fix from the error message
    const content = failedTool.result.content.toLowerCase();

    if (content.includes("missing")) {
      const action = `Add missing required fields for ${failedTool.toolName}`;
      if (unit) {
        // Update tool graph param snapshot to note the missing fields
        const node = unit.toolGraph.find(n => n.toolName === failedTool.toolName);
        if (node) {
          node.paramSnapshot = { ...node.paramSnapshot, _repairNote: "check required fields" };
        }
      }
      return action;
    }

    if (content.includes("timeout")) {
      const action = `Add timeout handling or fallback for ${failedTool.toolName}`;
      if (unit) {
        const node = unit.toolGraph.find(n => n.toolName === failedTool.toolName);
        if (node && !node.fallbackTool) {
          node.fallbackTool = "retry_with_timeout";
        }
      }
      return action;
    }

    return `Update parameter mapping for ${failedTool.toolName}`;
  }

  private repairSkillLayer(feedback: ExecutionFeedback, unit?: ExperienceUnit): string {
    if (unit && unit.skillGraph.length > 0) {
      // Reorder or remove problematic skill
      return `Adjust skill ordering in graph (${unit.skillGraph.map(n => n.skillName).join(" → ")})`;
    }
    return "Review skill selection and ordering";
  }

  private repairRepresentationLayer(feedback: ExecutionFeedback, unit?: ExperienceUnit): string {
    if (unit) {
      // Add the conflicting workspace tags to the unit's constraints
      const newConstraints = feedback.workspaceChanges?.filter(c =>
        c.includes("conflict") || c.includes("constraint")
      ) ?? [];
      unit.constraints.push(...newConstraints);
    }
    return "Update workspace tag mapping and constraint rules";
  }

  private repairReflectionLayer(_feedback: ExecutionFeedback, _unit?: ExperienceUnit): string {
    return "Promote known repair records to active avoidance rules";
  }
}
