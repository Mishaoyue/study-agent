/**
 * Structured types for the cross-task experience transfer system.
 *
 * Based on the patent: "面向多工具通用智能体的跨任务经验迁移与局部修正"
 */

// ---------------------------------------------------------------------------
// Graph structures
// ---------------------------------------------------------------------------

/** A node in a skill call graph. */
export type SkillNode = {
  skillName: string;
  /** Names of skills this node depends on (must complete before this one). */
  dependsOn: string[];
  /** Input template or parameter hints. */
  inputTemplate?: Record<string, unknown>;
};

/** A node in a tool call graph. */
export type ToolNode = {
  toolName: string;
  /** Ordered dependencies (tools that must run first). */
  dependsOn: string[];
  /** Snapshot of the parameters used in the historical execution. */
  paramSnapshot?: Record<string, unknown>;
  /** Fallback tool to use if this one fails. */
  fallbackTool?: string;
};

/** Minimal schema snapshot for a tool (field names + types). */
export type ToolSchemaSnapshot = {
  toolName: string;
  requiredFields: string[];
  optionalFields: string[];
  fieldTypes: Record<string, string>;
};

// ---------------------------------------------------------------------------
// Repair records
// ---------------------------------------------------------------------------

export type ErrorLayer = "representation" | "skill" | "tool" | "reflection";

export type RepairRecord = {
  id: string;
  timestamp: string;
  errorLayer: ErrorLayer;
  failureType: string;
  description: string;
  /** What was changed to fix the issue. */
  repairAction: string;
  /** Did the repair lead to a subsequent success? */
  repairSucceeded: boolean;
};

// ---------------------------------------------------------------------------
// Experience Unit — the core transferable knowledge object
// ---------------------------------------------------------------------------

export type ExperienceUnit = {
  id: string;

  // --- Context features ---
  goalFeatures: string[];
  goalEmbedding?: number[];
  workspaceTags: string[];
  constraints: string[];

  // --- Structured graphs ---
  skillGraph: SkillNode[];
  toolGraph: ToolNode[];
  toolSchemas: ToolSchemaSnapshot[];

  // --- Execution outcome ---
  resultLabel: "success" | "failure" | "partial";
  failureLabel?: string;
  repairRecords: RepairRecord[];

  // --- Weight & metadata ---
  weight: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
  successCount: number;
  failCount: number;
  consecutiveFailCount: number;
};

// ---------------------------------------------------------------------------
// Task representation (structured form of the current task)
// ---------------------------------------------------------------------------

export type TaskRepresentation = {
  taskId: string;
  goalDescription: string;
  goalFeatures: string[];
  goalEmbedding?: number[];
  workspaceTags: string[];
  candidateSkills: string[];
  candidateTools: string[];
  toolSchemas: ToolSchemaSnapshot[];
  constraints: string[];
};

// ---------------------------------------------------------------------------
// Transfer decision
// ---------------------------------------------------------------------------

export type LayerTransferStatus = "full" | "partial" | "none";

export type TransferDecision = {
  experienceId: string;
  matchScore: number;
  riskScore: number;
  layers: {
    representation: LayerTransferStatus;
    skill: LayerTransferStatus;
    tool: LayerTransferStatus;
    reflection: LayerTransferStatus;
  };
  /** Skill execution plan derived from the transfer. */
  skillPlan: string[];
  /** Tool execution plan derived from the transfer. */
  toolPlan: Array<{ toolName: string; params: Record<string, unknown>; fallback?: string }>;
  /** Failure avoidance rules transferred from the reflection layer. */
  avoidanceRules: string[];
};

// ---------------------------------------------------------------------------
// Match scores (intermediate results from multi-dim matching)
// ---------------------------------------------------------------------------

export type MatchScores = {
  goalSim: number;
  skillGraphSim: number;
  toolGraphSim: number;
  toolSchemaSim: number;
  workspaceSim: number;
  constraintSim: number;
  riskScore: number;
  overall: number;
};

// ---------------------------------------------------------------------------
// Execution feedback
// ---------------------------------------------------------------------------

export type ExecutionFeedback = {
  taskId: string;
  experienceId?: string;
  skillSequence: string[];
  toolSequence: Array<{ toolName: string; input: Record<string, unknown>; result: { ok: boolean; content: string } }>;
  success: boolean;
  failureType?: string;
  errorLayer?: ErrorLayer;
  workspaceChanges?: string[];
};
