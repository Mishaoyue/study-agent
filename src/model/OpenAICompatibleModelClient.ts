import type { ModelClient } from "./ModelClient.js";
import type { ModelRequest, ModelResponse } from "../types.js";
import { buildStructuredPrompt, parseStructuredResponse } from "./prompting.js";

type OpenAIChatResponse = {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
};

export class OpenAICompatibleModelClient implements ModelClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(input: { apiKey: string; baseUrl?: string; model?: string }) {
    this.apiKey = input.apiKey;
    this.baseUrl = (input.baseUrl ?? "https://api.openai.com").replace(/\/+$/, "");
    this.model = input.model ?? "gpt-4.1-mini";
  }

  private get endpoint(): string {
    return `${this.baseUrl}${this.baseUrl.includes("/v1") ? "" : "/v1"}/chat/completions`;
  }

  async respond(input: ModelRequest): Promise<ModelResponse> {
    const prompt = buildStructuredPrompt(input);
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.1,
        stream: false,
        response_format: { type: "json_object" },
        messages: this.buildMessages(prompt)
      })
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`OpenAI-compatible request failed: ${response.status} ${text}`);
    }

    const payload = (await response.json()) as OpenAIChatResponse;
    const content = payload.choices?.[0]?.message?.content;
    if (!content || typeof content !== "string") {
      throw new Error("Model returned an empty response.");
    }

    return parseStructuredResponse(content);
  }

  async *respondStreaming(
    input: ModelRequest
  ): AsyncGenerator<{ type: "token"; text: string }, ModelResponse> {
    const prompt = buildStructuredPrompt(input);
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.1,
        stream: true,
        response_format: { type: "json_object" },
        messages: this.buildMessages(prompt)
      })
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`OpenAI-compatible streaming request failed: ${response.status} ${text}`);
    }

    const body = response.body;
    if (!body) {
      throw new Error("Streaming response has no body.");
    }

    const accumulated: string[] = [];
    const decoder = new TextDecoder();
    let buffer = "";

    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data: ")) continue;
        const data = trimmed.slice(6);
        if (data === "[DONE]") continue;

        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{
              delta?: { content?: string | null };
            }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            accumulated.push(delta);
            yield { type: "token", text: delta };
          }
        } catch {
          // skip malformed SSE chunks
        }
      }
    }

    const fullContent = accumulated.join("");
    if (!fullContent) {
      throw new Error("Streaming produced no content.");
    }

    return parseStructuredResponse(fullContent);
  }

  private buildMessages(prompt: string) {
    return [
      {
        role: "system" as const,
        content: "You are a precise agent runtime planner. You MUST return valid JSON only with this exact schema: {\"message\": string, \"toolCalls\": [{\"toolName\": string, \"input\": object}]}"
      },
      {
        role: "user" as const,
        content: prompt
      }
    ];
  }
}
