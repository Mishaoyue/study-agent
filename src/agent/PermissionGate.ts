import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type { ToolDefinition, ToolCall } from "../types.js";

/**
 * Permission modes matching Claude Code's full set:
 *
 *   default       — Ask for approval on flagged tools (interactive)
 *   acceptEdits   — Auto-approve file edits, ask for others
 *   bypassPermissions — Allow everything without asking (dangerous)
 *   dontAsk       — Deny all flagged tools silently (non-interactive)
 *   plan          — Read-only mode: only allow read/search tools
 *   auto          — Approve everything except destructive ops
 *   bubble        — Forward approval request to parent agent
 */
export type PermissionPolicy =
  | "default"
  | "acceptEdits"
  | "bypassPermissions"
  | "dontAsk"
  | "plan"
  | "auto"
  | "bubble"
  // Legacy aliases
  | "allow-all"
  | "ask"
  | "deny-flagged";

export type PermissionDecision = {
  allowed: boolean;
  reason?: string;
};

// Tools considered read-only / safe in plan mode
const READ_ONLY_TOOLS = new Set([
  "read_file",
  "glob_files",
  "grep_text",
  "web_fetch",
  "web_search",
  "tasks_list",
  "task_get",
  "notebook_edit",  // read operation
  "export_session",
  "todo_write",
  "task_decompose",
  "tool_search",
]);

// Tools considered "edit" operations (auto-approved in acceptEdits mode)
const EDIT_TOOLS = new Set([
  "file_edit",
  "write_file",
  "notebook_edit",
]);

// Tools considered destructive (blocked in auto mode without explicit approval)
const DESTRUCTIVE_TOOLS = new Set([
  "bash",
  "background_bash",
]);

export class PermissionGate {
  private policy: PermissionPolicy;
  private readonly alwaysAllow = new Set<string>();
  private readonly alwaysDeny = new Set<string>();
  private readonly sessionApprovals = new Set<string>();
  private parentApprovalFn?: (tool: ToolDefinition, toolCall: ToolCall) => Promise<boolean>;

  constructor(options?: {
    policy?: PermissionPolicy;
    alwaysAllow?: string[];
    alwaysDeny?: string[];
    parentApprovalFn?: (tool: ToolDefinition, toolCall: ToolCall) => Promise<boolean>;
  }) {
    this.policy = options?.policy ?? "default";
    this.parentApprovalFn = options?.parentApprovalFn;

    for (const name of options?.alwaysAllow ?? []) {
      this.alwaysAllow.add(name);
    }
    for (const name of options?.alwaysDeny ?? []) {
      this.alwaysDeny.add(name);
    }
  }

  canUse(tool: ToolDefinition): PermissionDecision {
    // Explicit deny list always wins
    if (this.alwaysDeny.has(tool.name)) {
      return { allowed: false, reason: `Tool "${tool.name}" is in the deny list.` };
    }

    // Explicit allow list
    if (this.alwaysAllow.has(tool.name)) {
      return { allowed: true };
    }

    // Session-level approval
    if (this.sessionApprovals.has(tool.name)) {
      return { allowed: true };
    }

    // Normalize legacy aliases
    const effective = this.effectivePolicy();

    switch (effective) {
      case "bypassPermissions":
        return { allowed: true };

      case "plan":
        // Only allow read-only tools
        if (READ_ONLY_TOOLS.has(tool.name) || tool.name.startsWith("mcp_")) {
          return { allowed: true };
        }
        return {
          allowed: false,
          reason: `Tool "${tool.name}" is not allowed in plan mode (read-only).`
        };

      case "dontAsk":
        // Deny anything that requires approval, silently
        if (tool.requiresApproval) {
          return {
            allowed: false,
            reason: `Tool "${tool.name}" requires approval (denied by dontAsk policy).`
          };
        }
        return { allowed: true };

      case "acceptEdits":
        // Auto-approve edits, ask for everything else that needs approval
        if (EDIT_TOOLS.has(tool.name)) {
          return { allowed: true };
        }
        if (tool.requiresApproval) {
          return { allowed: false, reason: "__NEEDS_APPROVAL__" };
        }
        return { allowed: true };

      case "auto":
        // Auto-approve non-destructive, ask for destructive
        if (DESTRUCTIVE_TOOLS.has(tool.name) && tool.requiresApproval) {
          return { allowed: false, reason: "__NEEDS_APPROVAL__" };
        }
        return { allowed: true };

      case "bubble":
        // Forward to parent agent for approval
        if (tool.requiresApproval) {
          return { allowed: false, reason: "__NEEDS_BUBBLE__" };
        }
        return { allowed: true };

      case "default":
      default:
        // Interactive approval for flagged tools
        if (tool.requiresApproval) {
          return { allowed: false, reason: "__NEEDS_APPROVAL__" };
        }
        return { allowed: true };
    }
  }

  /**
   * Interactively ask the user to approve a tool call.
   */
  async requestApproval(
    tool: ToolDefinition,
    toolCall: ToolCall
  ): Promise<boolean> {
    const inputSummary = JSON.stringify(toolCall.input, null, 2);
    stdout.write(`\n[permission] Tool "${tool.name}" requires approval.\n`);
    stdout.write(`  Input: ${inputSummary}\n`);

    const rl = createInterface({ input: stdin, output: stdout });
    try {
      const answer = await rl.question("  Allow? (y)es / (n)o / (a)lways: ");
      const choice = answer.trim().toLowerCase();

      if (choice === "y" || choice === "yes") {
        return true;
      }

      if (choice === "a" || choice === "always") {
        this.sessionApprovals.add(tool.name);
        return true;
      }

      return false;
    } finally {
      rl.close();
    }
  }

  /**
   * Request approval from parent agent (bubble mode).
   */
  async requestBubbleApproval(
    tool: ToolDefinition,
    toolCall: ToolCall
  ): Promise<boolean> {
    if (this.parentApprovalFn) {
      return this.parentApprovalFn(tool, toolCall);
    }
    // Fallback to interactive if no parent
    return this.requestApproval(tool, toolCall);
  }

  /**
   * Check if a decision indicates interactive approval is needed.
   */
  needsInteractiveApproval(decision: PermissionDecision): boolean {
    return !decision.allowed && decision.reason === "__NEEDS_APPROVAL__";
  }

  /**
   * Check if a decision indicates bubble approval is needed.
   */
  needsBubbleApproval(decision: PermissionDecision): boolean {
    return !decision.allowed && decision.reason === "__NEEDS_BUBBLE__";
  }

  getPolicy(): PermissionPolicy {
    return this.policy;
  }

  setPolicy(policy: PermissionPolicy): void {
    this.policy = policy;
  }

  formatSummary(): string {
    const lines = [
      `Permission policy: ${this.policy}`,
      this.alwaysAllow.size > 0
        ? `Always allow: ${Array.from(this.alwaysAllow).join(", ")}`
        : "Always allow: (none)",
      this.alwaysDeny.size > 0
        ? `Always deny: ${Array.from(this.alwaysDeny).join(", ")}`
        : "Always deny: (none)",
      `Session approvals: ${this.sessionApprovals.size > 0 ? Array.from(this.sessionApprovals).join(", ") : "(none)"}`,
      "",
      "Available policies: default, acceptEdits, bypassPermissions, dontAsk, plan, auto, bubble"
    ];
    return lines.join("\n");
  }

  private effectivePolicy(): string {
    // Map legacy aliases
    switch (this.policy) {
      case "allow-all": return "bypassPermissions";
      case "ask": return "default";
      case "deny-flagged": return "dontAsk";
      default: return this.policy;
    }
  }
}
