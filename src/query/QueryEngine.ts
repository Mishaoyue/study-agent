import type { Agent } from "../agent/Agent.js";
import type { AgentEvent } from "../types.js";

export class QueryEngine {
  private readonly agent: Agent;
  private planMode = false;

  constructor(agent: Agent) {
    this.agent = agent;
  }

  isPlanMode(): boolean {
    return this.planMode;
  }

  setPlanMode(value: boolean): void {
    this.planMode = value;
  }

  async *run(input: string): AsyncGenerator<AgentEvent> {
    const prompt = this.planMode
      ? [
          "[Plan mode is active. Focus on analysis, decomposition, and verification steps before suggesting direct edits.]",
          input
        ].join("\n\n")
      : input;

    for await (const event of this.agent.handleUserInputStream(prompt)) {
      yield event;
    }
  }
}
