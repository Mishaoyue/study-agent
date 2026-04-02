import type { Agent } from "../agent/Agent.js";

export type LocalAgentTaskResult = {
  output: string;
  assistantMessages: string[];
};

export class LocalAgentTask {
  private readonly agent: Agent;
  private readonly description: string;

  constructor(input: { agent: Agent; description: string }) {
    this.agent = input.agent;
    this.description = input.description;
  }

  async runDetailed(prompt: string): Promise<LocalAgentTaskResult> {
    const messages = await this.agent.handleUserInput(prompt);
    const assistantMessages = messages
      .filter(message => message.role === "assistant")
      .map(message => message.content);

    return {
      assistantMessages,
      output: [
      `[task] ${this.description}`,
      assistantMessages.join("\n\n") || "No assistant output."
      ].join("\n")
    };
  }

  async run(prompt: string): Promise<string> {
    return (await this.runDetailed(prompt)).output;
  }
}
