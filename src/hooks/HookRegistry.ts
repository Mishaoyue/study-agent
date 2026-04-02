import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HookEvent =
  | "PreToolUse"
  | "PostToolUse"
  | "SessionStart"
  | "SessionEnd"
  | "UserPromptSubmit"
  | "PreCompact"
  | "PostCompact";

export type HookType = "command" | "function" | "prompt" | "agent" | "http";

export type HookInput = {
  event: HookEvent;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  toolResult?: { ok: boolean; content: string };
  userPrompt?: string;
  sessionId?: string;
};

export type HookResult = {
  ok: boolean;
  reason?: string;
  modifiedContent?: string;
  output?: string;
};

// --- Hook definition types ---

type CommandHookDef = {
  type: "command";
  command: string;
  matcher?: string;
  timeout?: number;
};

type FunctionHookDef = {
  type: "function";
  matcher?: string;
  fn: (input: HookInput) => Promise<HookResult> | HookResult;
};

/**
 * Prompt hook: sends the hook input to an LLM with a lightweight prompt
 * and expects a JSON { ok, reason? } response.
 */
type PromptHookDef = {
  type: "prompt";
  matcher?: string;
  /** The evaluation prompt template. {{event}}, {{toolName}}, {{input}} are replaced. */
  prompt: string;
  /** Model to use. Defaults to env HOOK_MODEL or "gpt-4.1-mini". */
  model?: string;
  timeout?: number;
};

/**
 * Agent hook: spawns a full agent turn with tool access for deeper verification.
 */
type AgentHookDef = {
  type: "agent";
  matcher?: string;
  /** System prompt for the agent hook. */
  prompt: string;
  model?: string;
  timeout?: number;
};

/**
 * HTTP hook: POSTs the hook input JSON to an external URL and parses
 * the JSON response { ok, reason?, modifiedContent? }.
 */
type HttpHookDef = {
  type: "http";
  matcher?: string;
  url: string;
  /** Extra headers to include. */
  headers?: Record<string, string>;
  timeout?: number;
};

export type HookDefinition =
  | CommandHookDef
  | FunctionHookDef
  | PromptHookDef
  | AgentHookDef
  | HttpHookDef;

type RegisteredHook = {
  event: HookEvent;
  definition: HookDefinition;
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export class HookRegistry {
  private readonly hooks: RegisteredHook[] = [];

  register(event: HookEvent, definition: HookDefinition): void {
    this.hooks.push({ event, definition });
  }

  /**
   * Load hooks from settings (Claude Code settings.json format).
   */
  loadFromSettings(settings: Record<string, unknown>): number {
    const hooksSection = settings.hooks;
    if (!hooksSection || typeof hooksSection !== "object") return 0;

    let count = 0;
    for (const [event, rules] of Object.entries(hooksSection as Record<string, unknown>)) {
      if (!isValidEvent(event) || !Array.isArray(rules)) continue;

      for (const rule of rules) {
        if (!rule || typeof rule !== "object") continue;
        const { matcher, hooks: hookDefs } = rule as {
          matcher?: string;
          hooks?: unknown[];
        };
        if (!Array.isArray(hookDefs)) continue;

        for (const def of hookDefs) {
          if (!def || typeof def !== "object") continue;
          const d = def as Record<string, unknown>;
          const hookMatcher = matcher ?? undefined;
          const hookTimeout = typeof d.timeout === "number" ? d.timeout : undefined;

          if (d.type === "command" && typeof d.command === "string") {
            this.register(event as HookEvent, {
              type: "command",
              command: d.command,
              matcher: hookMatcher,
              timeout: hookTimeout
            });
            count++;
          } else if (d.type === "prompt" && typeof d.prompt === "string") {
            this.register(event as HookEvent, {
              type: "prompt",
              prompt: d.prompt,
              matcher: hookMatcher,
              model: typeof d.model === "string" ? d.model : undefined,
              timeout: hookTimeout
            });
            count++;
          } else if (d.type === "agent" && typeof d.prompt === "string") {
            this.register(event as HookEvent, {
              type: "agent",
              prompt: d.prompt,
              matcher: hookMatcher,
              model: typeof d.model === "string" ? d.model : undefined,
              timeout: hookTimeout
            });
            count++;
          } else if (d.type === "http" && typeof d.url === "string") {
            this.register(event as HookEvent, {
              type: "http",
              url: d.url,
              matcher: hookMatcher,
              headers: d.headers && typeof d.headers === "object"
                ? d.headers as Record<string, string>
                : undefined,
              timeout: hookTimeout
            });
            count++;
          }
        }
      }
    }
    return count;
  }

  /**
   * Execute all matching hooks. Short-circuits on first blocking result.
   */
  async execute(input: HookInput): Promise<HookResult> {
    const matching = this.hooks.filter(
      (h) => h.event === input.event && matchesTool(h.definition, input.toolName)
    );

    if (matching.length === 0) return { ok: true };

    const results: HookResult[] = [];

    for (const hook of matching) {
      const result = await executeOne(hook.definition, input);
      results.push(result);
      if (!result.ok) return result;
    }

    const outputs = results.map(r => r.output).filter(Boolean).join("\n");
    const lastModified = results.map(r => r.modifiedContent).filter(Boolean).pop();

    return {
      ok: true,
      output: outputs || undefined,
      modifiedContent: lastModified
    };
  }

  list(): Array<{ event: HookEvent; type: HookType; matcher?: string }> {
    return this.hooks.map(h => ({
      event: h.event,
      type: h.definition.type,
      matcher: h.definition.matcher
    }));
  }

  clear(): void {
    this.hooks.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isValidEvent(s: string): s is HookEvent {
  return [
    "PreToolUse", "PostToolUse", "SessionStart", "SessionEnd",
    "UserPromptSubmit", "PreCompact", "PostCompact"
  ].includes(s);
}

function matchesTool(def: HookDefinition, toolName?: string): boolean {
  if (!def.matcher) return true;
  if (!toolName) return true;
  if (def.matcher === "*") return true;
  if (def.matcher.endsWith("*")) {
    return toolName.startsWith(def.matcher.slice(0, -1));
  }
  return toolName === def.matcher;
}

async function executeOne(def: HookDefinition, input: HookInput): Promise<HookResult> {
  switch (def.type) {
    case "function":
      return executeFunctionHook(def, input);
    case "command":
      return executeCommandHook(def, input);
    case "prompt":
      return executePromptHook(def, input);
    case "agent":
      return executeAgentHook(def, input);
    case "http":
      return executeHttpHook(def, input);
  }
}

// --- Command hook ---

async function executeCommandHook(def: CommandHookDef, input: HookInput): Promise<HookResult> {
  const timeout = def.timeout ?? 10_000;
  const env: Record<string, string> = {
    ...process.env as Record<string, string>,
    HOOK_EVENT: input.event,
    HOOK_TOOL_NAME: input.toolName ?? "",
    HOOK_SESSION_ID: input.sessionId ?? ""
  };

  try {
    env.HOOK_INPUT = JSON.stringify(input);
  } catch { /* skip */ }

  try {
    const { stdout, stderr } = await execFileAsync(
      "bash", ["-lc", def.command],
      { timeout, env, maxBuffer: 512 * 1024 }
    );
    const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");

    try {
      const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
      return {
        ok: parsed.ok !== false,
        reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
        modifiedContent: typeof parsed.modifiedContent === "string" ? parsed.modifiedContent : undefined,
        output
      };
    } catch {
      return { ok: true, output };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const exitCode = error && typeof error === "object" && "code" in error
      ? (error as { code: unknown }).code : null;
    if (exitCode === 2) return { ok: false, reason: message };
    return { ok: true, output: `Hook warning: ${message}` };
  }
}

// --- Function hook ---

async function executeFunctionHook(def: FunctionHookDef, input: HookInput): Promise<HookResult> {
  try {
    return await def.fn(input);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

// --- Prompt hook (LLM evaluation) ---

async function executePromptHook(def: PromptHookDef, input: HookInput): Promise<HookResult> {
  const timeout = def.timeout ?? 15_000;
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com").replace(/\/+$/, "");
  const model = def.model ?? process.env.HOOK_MODEL ?? "gpt-4.1-mini";

  if (!apiKey) {
    return { ok: true, output: "Prompt hook skipped: no OPENAI_API_KEY set." };
  }

  // Interpolate template variables
  const prompt = def.prompt
    .replace(/\{\{event\}\}/g, input.event)
    .replace(/\{\{toolName\}\}/g, input.toolName ?? "")
    .replace(/\{\{input\}\}/g, JSON.stringify(input.toolInput ?? {}))
    .replace(/\{\{userPrompt\}\}/g, input.userPrompt ?? "");

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 256,
        messages: [
          { role: "system", content: "You are a safety evaluator. Respond with JSON only: {\"ok\": boolean, \"reason\": string}" },
          { role: "user", content: prompt }
        ]
      })
    });

    clearTimeout(timer);

    if (!response.ok) {
      return { ok: true, output: `Prompt hook API error: ${response.status}` };
    }

    const data = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) return { ok: true, output: "Prompt hook returned empty." };

    try {
      const parsed = JSON.parse(content) as { ok?: boolean; reason?: string };
      return {
        ok: parsed.ok !== false,
        reason: parsed.reason,
        output: content
      };
    } catch {
      return { ok: true, output: content };
    }
  } catch (error) {
    return { ok: true, output: `Prompt hook error: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// --- Agent hook (full agent turn) ---

async function executeAgentHook(def: AgentHookDef, input: HookInput): Promise<HookResult> {
  // Agent hooks use the same API as prompt hooks but with a richer system prompt
  // and tool-use context. For this implementation we delegate to prompt hook with
  // an enriched prompt that includes tool context.
  const enrichedPrompt = [
    def.prompt,
    "",
    `Event: ${input.event}`,
    input.toolName ? `Tool: ${input.toolName}` : "",
    input.toolInput ? `Input: ${JSON.stringify(input.toolInput)}` : "",
    input.toolResult ? `Result: ok=${input.toolResult.ok}, content=${input.toolResult.content.slice(0, 500)}` : "",
    "",
    "Evaluate and respond with JSON: {\"ok\": boolean, \"reason\": string}"
  ].filter(Boolean).join("\n");

  return executePromptHook(
    { type: "prompt", prompt: enrichedPrompt, model: def.model, timeout: def.timeout ?? 30_000 },
    input
  );
}

// --- HTTP hook (webhook) ---

async function executeHttpHook(def: HttpHookDef, input: HookInput): Promise<HookResult> {
  const timeout = def.timeout ?? 10_000;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(def.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...def.headers
      },
      body: JSON.stringify(input)
    });

    clearTimeout(timer);

    if (!response.ok) {
      return { ok: true, output: `HTTP hook returned ${response.status}` };
    }

    const text = await response.text();
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return {
        ok: parsed.ok !== false,
        reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
        modifiedContent: typeof parsed.modifiedContent === "string" ? parsed.modifiedContent : undefined,
        output: text
      };
    } catch {
      return { ok: true, output: text };
    }
  } catch (error) {
    return { ok: true, output: `HTTP hook error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
