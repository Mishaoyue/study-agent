import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  ExperienceUnit,
  TaskRepresentation,
  MatchScores,
  ToolSchemaSnapshot,
  SkillNode,
  ToolNode
} from "./types.js";

/**
 * ExperienceStore — manages the lifecycle of Experience Units.
 *
 * Responsibilities:
 *   - Encode new experience units from execution traces
 *   - Two-stage retrieval: vector recall → structural re-ranking
 *   - Multi-dimensional matching (patent S3 formula)
 *   - Weight updates with time decay and consecutive-failure penalty
 */

// ---------------------------------------------------------------------------
// Matching config (patent formula parameters)
// ---------------------------------------------------------------------------

type MatchConfig = {
  d1: number; d2: number; d3: number; d4: number; d5: number; d6: number;
  d7: number; d8: number;
  tau1: number; tau2: number; tau3: number; tau4: number; tau5: number; tau6: number;
  k: number; // sigmoid temperature
};

type WeightConfig = {
  mu: number;
  gamma: number;
  p: number;
  q: number;
  alpha: number;
  r: number;
  wMin: number;
  wMax: number;
};

const DEFAULT_MATCH_CONFIG: MatchConfig = {
  d1: 0.20, d2: 0.20, d3: 0.20, d4: 0.15, d5: 0.15, d6: 0.10,
  d7: 2.0, d8: 0.10,
  tau1: 0.3, tau2: 0.3, tau3: 0.3, tau4: 0.4, tau5: 0.2, tau6: 0.2,
  k: 8
};

const DEFAULT_WEIGHT_CONFIG: WeightConfig = {
  mu: 0.9,
  gamma: 0.995,
  p: 1.0,
  q: 0.5,
  alpha: 0.3,
  r: 0.8,
  wMin: 0.05,
  wMax: 5.0
};

export class ExperienceStore {
  private units: ExperienceUnit[] = [];
  private readonly filePath: string;
  private readonly matchCfg: MatchConfig;
  private readonly weightCfg: WeightConfig;

  constructor(
    configDir: string,
    options?: { matchConfig?: Partial<MatchConfig>; weightConfig?: Partial<WeightConfig> }
  ) {
    this.filePath = join(configDir, "experience-store.json");
    this.matchCfg = { ...DEFAULT_MATCH_CONFIG, ...options?.matchConfig };
    this.weightCfg = { ...DEFAULT_WEIGHT_CONFIG, ...options?.weightConfig };
  }

  async init(): Promise<void> {
    await mkdir(join(this.filePath, ".."), { recursive: true }).catch(() => {});
    try {
      const content = await readFile(this.filePath, "utf8");
      this.units = JSON.parse(content) as ExperienceUnit[];
    } catch {
      this.units = [];
    }
  }

  // =========================================================================
  // S1: Encode a new experience unit from execution trace
  // =========================================================================

  encodeUnit(input: {
    goalFeatures: string[];
    workspaceTags: string[];
    constraints: string[];
    skillSequence: string[];
    toolSequence: Array<{ toolName: string; params: Record<string, unknown> }>;
    toolSchemas: ToolSchemaSnapshot[];
    resultLabel: "success" | "failure" | "partial";
    failureLabel?: string;
  }): ExperienceUnit {
    const now = new Date().toISOString();
    const unit: ExperienceUnit = {
      id: `exp_${randomUUID().slice(0, 10)}`,
      goalFeatures: input.goalFeatures,
      workspaceTags: input.workspaceTags,
      constraints: input.constraints,
      skillGraph: this.buildSkillGraph(input.skillSequence),
      toolGraph: this.buildToolGraph(input.toolSequence),
      toolSchemas: input.toolSchemas,
      resultLabel: input.resultLabel,
      failureLabel: input.failureLabel,
      repairRecords: [],
      weight: 1.0,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now,
      successCount: input.resultLabel === "success" ? 1 : 0,
      failCount: input.resultLabel === "failure" ? 1 : 0,
      consecutiveFailCount: input.resultLabel === "failure" ? 1 : 0
    };

    this.units.push(unit);
    return unit;
  }

  // =========================================================================
  // S2: Two-stage retrieval
  // =========================================================================

  retrieve(task: TaskRepresentation, topK = 5): Array<{ unit: ExperienceUnit; scores: MatchScores }> {
    if (this.units.length === 0) return [];

    // Stage 1: coarse recall by goal + workspace keyword overlap
    const candidates = this.units
      .filter(u => u.weight >= this.weightCfg.wMin) // skip frozen
      .map(u => ({
        unit: u,
        coarseScore: this.coarseScore(task, u)
      }))
      .sort((a, b) => b.coarseScore - a.coarseScore)
      .slice(0, topK * 3); // over-retrieve for re-ranking

    // Stage 2: structural re-ranking with full multi-dim matching
    const ranked = candidates
      .map(c => ({
        unit: c.unit,
        scores: this.computeMatchScores(task, c.unit)
      }))
      .sort((a, b) => b.scores.overall - a.scores.overall)
      .slice(0, topK);

    return ranked;
  }

  // =========================================================================
  // S3: Multi-dimensional matching (patent formula)
  // =========================================================================

  computeMatchScores(task: TaskRepresentation, unit: ExperienceUnit): MatchScores {
    const cfg = this.matchCfg;

    const goalSim = this.jaccardSimilarity(task.goalFeatures, unit.goalFeatures);
    const skillGraphSim = this.namedGraphSimilarity(
      task.candidateSkills.map(s => ({ name: s, dependsOn: [] })),
      unit.skillGraph.map(n => ({ name: n.skillName, dependsOn: n.dependsOn }))
    );
    const toolGraphSim = this.namedGraphSimilarity(
      task.candidateTools.map(t => ({ name: t, dependsOn: [] })),
      unit.toolGraph.map(n => ({ name: n.toolName, dependsOn: n.dependsOn }))
    );
    const toolSchemaSim = this.schemaSimilarity(task.toolSchemas, unit.toolSchemas);
    const workspaceSim = this.jaccardSimilarity(task.workspaceTags, unit.workspaceTags);
    const constraintSim = this.jaccardSimilarity(task.constraints, unit.constraints);
    const riskScore = this.computeRiskScore(unit, toolSchemaSim, constraintSim);

    // Patent formula: MatchScore = Σ(di * σ(Simi - τi) + d8*SGS*TGS) / exp(d7*Risk)
    const sig = (x: number) => 1 / (1 + Math.exp(-cfg.k * x));

    const numerator =
      cfg.d1 * sig(goalSim - cfg.tau1) +
      cfg.d2 * sig(skillGraphSim - cfg.tau2) +
      cfg.d3 * sig(toolGraphSim - cfg.tau3) +
      cfg.d4 * sig(toolSchemaSim - cfg.tau4) +
      cfg.d5 * sig(workspaceSim - cfg.tau5) +
      cfg.d6 * sig(constraintSim - cfg.tau6) +
      cfg.d8 * skillGraphSim * toolGraphSim;

    const overall = numerator / Math.exp(cfg.d7 * riskScore);

    return { goalSim, skillGraphSim, toolGraphSim, toolSchemaSim, workspaceSim, constraintSim, riskScore, overall };
  }

  // =========================================================================
  // Risk score (patent formula)
  // =========================================================================

  private computeRiskScore(
    unit: ExperienceUnit,
    toolSchemaSim: number,
    constraintSim: number
  ): number {
    const total = unit.successCount + unit.failCount;
    const histFailRate = total > 0 ? unit.failCount / total : 0;
    const schemaGap = 1 - toolSchemaSim;
    const constraintConflict = 1 - constraintSim;

    // Skill volatility: approximate by consecutive fail ratio
    const skillVolatility = total > 2
      ? unit.consecutiveFailCount / Math.max(total, 1)
      : 0;

    // Time staleness
    const daysSinceUse = (Date.now() - new Date(unit.lastUsedAt).getTime()) / (86400000);
    const gammaR = 0.97;
    const timeStaleness = 1 - Math.pow(gammaR, daysSinceUse);

    return (
      0.30 * histFailRate +
      0.25 * schemaGap +
      0.20 * constraintConflict +
      0.10 * skillVolatility +
      0.15 * timeStaleness
    );
  }

  // =========================================================================
  // Weight update (patent S7 formula)
  // =========================================================================

  updateWeight(
    unitId: string,
    outcome: { success: boolean; repaired: boolean }
  ): void {
    const unit = this.units.find(u => u.id === unitId);
    if (!unit) return;

    const cfg = this.weightCfg;
    const daysSinceUpdate = (Date.now() - new Date(unit.updatedAt).getTime()) / 86400000;
    const timeDecay = Math.pow(cfg.gamma, daysSinceUpdate);

    const successGain = outcome.success ? 1.0 : 0;
    const failureLoss = outcome.success ? 0 : 1.0;
    const repairGain = outcome.repaired && outcome.success ? 1.0 : 0;

    const rawWeight =
      cfg.mu * timeDecay * unit.weight +
      cfg.p * successGain -
      cfg.q * (1 + cfg.alpha * unit.consecutiveFailCount) * failureLoss +
      cfg.r * repairGain;

    unit.weight = Math.max(cfg.wMin, Math.min(cfg.wMax, rawWeight));
    unit.updatedAt = new Date().toISOString();
    unit.lastUsedAt = new Date().toISOString();

    if (outcome.success) {
      unit.successCount++;
      unit.consecutiveFailCount = 0;
    } else {
      unit.failCount++;
      unit.consecutiveFailCount++;
    }
  }

  // =========================================================================
  // Persistence
  // =========================================================================

  async save(): Promise<void> {
    await writeFile(this.filePath, JSON.stringify(this.units, null, 2), "utf8");
  }

  getAll(): ExperienceUnit[] {
    return [...this.units];
  }

  getById(id: string): ExperienceUnit | undefined {
    return this.units.find(u => u.id === id);
  }

  formatSummary(): string {
    const success = this.units.filter(u => u.resultLabel === "success").length;
    const failed = this.units.filter(u => u.resultLabel === "failure").length;
    const frozen = this.units.filter(u => u.weight <= this.weightCfg.wMin).length;
    return [
      `Experience units: ${this.units.length} total`,
      `  success: ${success}, failure: ${failed}, frozen: ${frozen}`,
      `  avg weight: ${this.units.length > 0 ? (this.units.reduce((s, u) => s + u.weight, 0) / this.units.length).toFixed(3) : "N/A"}`
    ].join("\n");
  }

  // =========================================================================
  // Similarity helpers
  // =========================================================================

  private coarseScore(task: TaskRepresentation, unit: ExperienceUnit): number {
    const goalOverlap = this.jaccardSimilarity(task.goalFeatures, unit.goalFeatures);
    const wsOverlap = this.jaccardSimilarity(task.workspaceTags, unit.workspaceTags);
    return 0.6 * goalOverlap + 0.4 * wsOverlap;
  }

  private jaccardSimilarity(a: string[], b: string[]): number {
    if (a.length === 0 && b.length === 0) return 1;
    const setA = new Set(a.map(s => s.toLowerCase()));
    const setB = new Set(b.map(s => s.toLowerCase()));
    let intersection = 0;
    for (const item of setA) {
      if (setB.has(item)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }

  private namedGraphSimilarity(a: Array<{ name: string; dependsOn: string[] }>, b: typeof a): number {
    const namesA = new Set(a.map(n => n.name));
    const namesB = new Set(b.map(n => n.name));

    // Node overlap
    let nodeIntersection = 0;
    for (const name of namesA) { if (namesB.has(name)) nodeIntersection++; }
    const nodeUnion = namesA.size + namesB.size - nodeIntersection;
    const nodeJaccard = nodeUnion === 0 ? 0 : nodeIntersection / nodeUnion;

    // Edge overlap (dependency pairs)
    const edgesA = new Set<string>();
    for (const node of a) {
      for (const dep of node.dependsOn) edgesA.add(`${dep}->${node.name}`);
    }
    const edgesB = new Set<string>();
    for (const node of b) {
      for (const dep of node.dependsOn) edgesB.add(`${dep}->${node.name}`);
    }
    let edgeIntersection = 0;
    for (const e of edgesA) { if (edgesB.has(e)) edgeIntersection++; }
    const edgeUnion = edgesA.size + edgesB.size - edgeIntersection;
    const edgeJaccard = edgeUnion === 0 ? (edgesA.size === 0 && edgesB.size === 0 ? 1 : 0) : edgeIntersection / edgeUnion;

    return 0.5 * nodeJaccard + 0.5 * edgeJaccard;
  }

  private schemaSimilarity(a: ToolSchemaSnapshot[], b: ToolSchemaSnapshot[]): number {
    if (a.length === 0 && b.length === 0) return 1;
    if (a.length === 0 || b.length === 0) return 0;

    let totalSim = 0;
    let matched = 0;

    for (const schemaA of a) {
      const schemaB = b.find(s => s.toolName === schemaA.toolName);
      if (!schemaB) continue;
      matched++;

      // Field overlap
      const allFieldsA = new Set([...schemaA.requiredFields, ...schemaA.optionalFields]);
      const allFieldsB = new Set([...schemaB.requiredFields, ...schemaB.optionalFields]);
      const fieldSim = this.jaccardSimilarity([...allFieldsA], [...allFieldsB]);

      // Required field coverage
      const reqCoverage = schemaA.requiredFields.length === 0 ? 1 :
        schemaA.requiredFields.filter(f => allFieldsB.has(f)).length / schemaA.requiredFields.length;

      // Type compatibility
      let typeMatch = 0;
      let typeTotal = 0;
      for (const [field, type] of Object.entries(schemaA.fieldTypes)) {
        if (schemaB.fieldTypes[field]) {
          typeTotal++;
          if (schemaB.fieldTypes[field] === type) typeMatch++;
        }
      }
      const typeSim = typeTotal === 0 ? 1 : typeMatch / typeTotal;

      totalSim += 0.3 * fieldSim + 0.4 * reqCoverage + 0.3 * typeSim;
    }

    return matched === 0 ? 0 : totalSim / Math.max(a.length, b.length);
  }

  // =========================================================================
  // Graph builders
  // =========================================================================

  private buildSkillGraph(sequence: string[]): SkillNode[] {
    return sequence.map((name, i) => ({
      skillName: name,
      dependsOn: i > 0 ? [sequence[i - 1]] : []
    }));
  }

  private buildToolGraph(sequence: Array<{ toolName: string; params: Record<string, unknown> }>): ToolNode[] {
    return sequence.map((entry, i) => ({
      toolName: entry.toolName,
      dependsOn: i > 0 ? [sequence[i - 1].toolName] : [],
      paramSnapshot: entry.params
    }));
  }
}
