import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolDefinition } from "../types.js";

const execFileAsync = promisify(execFile);

/**
 * Web search tool. Supports multiple backends:
 *   1. SEARCH_API_KEY set → uses a search API (SerpAPI / Brave / Tavily)
 *   2. Fallback → uses `ddgr` CLI (DuckDuckGo) if installed
 *   3. Final fallback → returns an error asking the user to configure a search provider
 */
export const webSearchTool: ToolDefinition = {
  name: "web_search",
  description:
    "Search the web for information. Returns a list of results with titles, URLs, and snippets. " +
    "Supports SEARCH_PROVIDER env var (brave, serpapi, tavily) with SEARCH_API_KEY, " +
    "or falls back to ddgr CLI.",
  inputSchema: {
    required: ["query"]
  },
  async execute(input) {
    const query = String(input.query ?? "").trim();
    const limit = Math.min(Number(input.limit ?? 10), 20);

    if (!query) {
      return { ok: false, content: "Missing `query`." };
    }

    const apiKey = process.env.SEARCH_API_KEY;
    const provider = (process.env.SEARCH_PROVIDER ?? "").toLowerCase();

    // Try API-based search if configured
    if (apiKey) {
      try {
        if (provider === "brave") {
          return await searchBrave(query, limit, apiKey);
        }
        if (provider === "tavily") {
          return await searchTavily(query, limit, apiKey);
        }
        // Default: SerpAPI
        return await searchSerpApi(query, limit, apiKey);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, content: `Search API error: ${message}` };
      }
    }

    // Fallback: ddgr CLI
    try {
      return await searchDdgr(query, limit);
    } catch {
      return {
        ok: false,
        content:
          "No search provider configured. Set SEARCH_API_KEY and optionally " +
          "SEARCH_PROVIDER (brave|serpapi|tavily), or install ddgr for DuckDuckGo fallback."
      };
    }
  }
};

type SearchResult = { title: string; url: string; snippet: string };

function formatResults(results: SearchResult[]): string {
  if (results.length === 0) return "No results found.";
  return results
    .map(
      (r, i) =>
        `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`
    )
    .join("\n\n");
}

async function searchBrave(
  query: string,
  limit: number,
  apiKey: string
): Promise<{ ok: boolean; content: string }> {
  const params = new URLSearchParams({ q: query, count: String(limit) });
  const response = await fetch(
    `https://api.search.brave.com/res/v1/web/search?${params}`,
    {
      headers: {
        accept: "application/json",
        "x-subscription-token": apiKey
      }
    }
  );

  if (!response.ok) {
    throw new Error(`Brave API: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };

  const results: SearchResult[] = (data.web?.results ?? []).map(r => ({
    title: r.title ?? "",
    url: r.url ?? "",
    snippet: r.description ?? ""
  }));

  return { ok: true, content: formatResults(results) };
}

async function searchSerpApi(
  query: string,
  limit: number,
  apiKey: string
): Promise<{ ok: boolean; content: string }> {
  const params = new URLSearchParams({
    q: query,
    api_key: apiKey,
    num: String(limit),
    engine: "google"
  });
  const response = await fetch(`https://serpapi.com/search.json?${params}`);

  if (!response.ok) {
    throw new Error(`SerpAPI: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    organic_results?: Array<{ title?: string; link?: string; snippet?: string }>;
  };

  const results: SearchResult[] = (data.organic_results ?? [])
    .slice(0, limit)
    .map(r => ({
      title: r.title ?? "",
      url: r.link ?? "",
      snippet: r.snippet ?? ""
    }));

  return { ok: true, content: formatResults(results) };
}

async function searchTavily(
  query: string,
  limit: number,
  apiKey: string
): Promise<{ ok: boolean; content: string }> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: limit
    })
  });

  if (!response.ok) {
    throw new Error(`Tavily: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };

  const results: SearchResult[] = (data.results ?? []).map(r => ({
    title: r.title ?? "",
    url: r.url ?? "",
    snippet: r.content ?? ""
  }));

  return { ok: true, content: formatResults(results) };
}

async function searchDdgr(
  query: string,
  limit: number
): Promise<{ ok: boolean; content: string }> {
  const result = await execFileAsync(
    "ddgr",
    ["--json", "--num", String(limit), query],
    { maxBuffer: 1024 * 1024, timeout: 15_000 }
  );

  const entries = JSON.parse(result.stdout) as Array<{
    title?: string;
    url?: string;
    abstract?: string;
  }>;

  const results: SearchResult[] = entries.map(e => ({
    title: e.title ?? "",
    url: e.url ?? "",
    snippet: e.abstract ?? ""
  }));

  return { ok: true, content: formatResults(results) };
}
