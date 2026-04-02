import type { ModelRequest, ModelResponse } from "../types.js";

export interface ModelClient {
  respond(input: ModelRequest): Promise<ModelResponse>;

  /**
   * Optional streaming variant. Yields partial text tokens, then returns the
   * final ModelResponse (with complete message and tool calls).
   * Clients that do not support streaming can omit this — the Agent will
   * fall back to the non-streaming `respond()`.
   */
  respondStreaming?(
    input: ModelRequest
  ): AsyncGenerator<{ type: "token"; text: string }, ModelResponse>;
}
