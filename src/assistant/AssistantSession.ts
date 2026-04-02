import type { Agent } from "../agent/Agent.js";

export class AssistantSession {
  private readonly agent: Agent;

  constructor(agent: Agent) {
    this.agent = agent;
  }

  formatStatus(): string {
    const messages = this.agent.getMessages();
    const total = messages.length;
    const lastAssistant = [...messages].reverse().find(message => message.role === "assistant");
    const preview = lastAssistant?.content
      ? lastAssistant.content.replace(/\s+/g, " ").slice(0, 140)
      : "No assistant response yet.";

    return [
      "Assistant Session",
      `Messages: ${total}`,
      `Latest assistant summary: ${preview}`
    ].join("\n");
  }

  suggestNextAction(): string {
    const messages = this.agent.getMessages();
    const last = messages.at(-1);
    if (!last) {
      return "Start by describing a goal, file, or bug to investigate.";
    }
    if (last.role === "tool") {
      return "There is fresh tool output. A good next step is to summarize it or act on it.";
    }
    if (last.role === "assistant") {
      return "The assistant has responded. You can ask for a follow-up edit, verification, or delegation.";
    }
    return "Continue the current thread or break the work into a smaller delegated task.";
  }
}
