import type { ModelClient } from "./ModelClient.js";
import { HeuristicModelClient } from "./HeuristicModelClient.js";
import { OpenAICompatibleModelClient } from "./OpenAICompatibleModelClient.js";

export function createModelClient(options?: {
  mode?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
}): ModelClient {
  const mode = (options?.mode ?? process.env.CLEAN_AGENT_MODEL ?? "heuristic").toLowerCase();

  if (mode === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is required when CLEAN_AGENT_MODEL=openai");
    }

    return new OpenAICompatibleModelClient({
      apiKey,
      baseUrl: options?.openaiBaseUrl ?? process.env.OPENAI_BASE_URL,
      model: options?.openaiModel ?? process.env.OPENAI_MODEL
    });
  }

  return new HeuristicModelClient();
}
