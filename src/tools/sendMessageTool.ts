import type { ToolDefinition } from "../types.js";

/**
 * SendMessage tool — allows agents to send messages to teammates.
 * Requires a TeamManager to be attached to the execution context.
 */
export const sendMessageTool: ToolDefinition = {
  name: "send_message",
  description:
    "Send a message to a teammate agent. " +
    "Parameters: to (agent name, required), text (message content, required).",
  inputSchema: {
    required: ["to", "text"]
  },
  async execute(input, context) {
    const to = String(input.to ?? "").trim();
    const text = String(input.text ?? "").trim();

    if (!to) return { ok: false, content: "Missing `to` (agent name)." };
    if (!text) return { ok: false, content: "Missing `text`." };

    const teamManager = (context as Record<string, unknown>).teamManager as
      | { sendMessage(from: string, to: string, text: string): Promise<void>; getMember(name: string): unknown }
      | undefined;

    if (!teamManager) {
      return { ok: false, content: "Team mode is not active. Start a team session first." };
    }

    const recipient = teamManager.getMember(to);
    if (!recipient) {
      return { ok: false, content: `Agent "${to}" is not a registered team member.` };
    }

    const from = String((context as Record<string, unknown>).agentName ?? "agent");
    await teamManager.sendMessage(from, to, text);

    return { ok: true, content: `Message sent to ${to}.` };
  }
};
