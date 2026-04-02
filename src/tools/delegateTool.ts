import type { ToolDefinition } from "../types.js";

export const delegateTool: ToolDefinition = {
  name: "delegate",
  description: "Delegate a focused subtask to a nested agent and return its summary.",
  inputSchema: {
    required: ["prompt"]
  },
  async execute(input, context) {
    const prompt = String(input.prompt ?? "").trim();
    const profile = String(input.profile ?? "").trim();
    if (!prompt) {
      return { ok: false, content: "Missing `prompt`." };
    }

    if (!context.delegate) {
      return {
        ok: false,
        content: "Delegate support is not available in this runtime."
      };
    }

    const summary = await context.delegate(prompt, {
      profile: profile || undefined
    });
    return {
      ok: true,
      content: `Delegated task summary:\n${summary}`
    };
  }
};
