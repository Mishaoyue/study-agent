import type { ToolDefinition } from "../types.js";

/**
 * Fetches the content of a URL and returns it as text.
 * Strips HTML tags by default for readability.
 */
export const webFetchTool: ToolDefinition = {
  name: "web_fetch",
  description:
    "Fetch the content of a URL and return it as text. " +
    "Set raw=true to get the original HTML instead of stripped text. " +
    "Useful for reading web pages, API responses, and documentation.",
  inputSchema: {
    required: ["url"]
  },
  async execute(input) {
    const url = String(input.url ?? "").trim();
    const raw = Boolean(input.raw ?? false);
    const maxLength = Number(input.max_length ?? 50_000);

    if (!url) {
      return { ok: false, content: "Missing `url`." };
    }

    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return { ok: false, content: "URL must start with http:// or https://" };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30_000);

      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "user-agent": "clean-agent/0.1.0",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        },
        redirect: "follow"
      });

      clearTimeout(timeout);

      if (!response.ok) {
        return {
          ok: false,
          content: `HTTP ${response.status} ${response.statusText}`
        };
      }

      let body = await response.text();

      if (!raw && isHtml(body)) {
        body = stripHtml(body);
      }

      if (body.length > maxLength) {
        body = body.slice(0, maxLength) + `\n\n[Truncated at ${maxLength} characters]`;
      }

      return {
        ok: true,
        content: body.trim() || "(empty response)"
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, content: `Fetch failed: ${message}` };
    }
  }
};

function isHtml(text: string): boolean {
  const lower = text.trimStart().slice(0, 200).toLowerCase();
  return lower.includes("<!doctype html") || lower.includes("<html") || lower.includes("<head");
}

function stripHtml(html: string): string {
  // Remove script and style blocks
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<nav[\s\S]*?<\/nav>/gi, "")
    .replace(/<footer[\s\S]*?<\/footer>/gi, "");

  // Convert common block elements to newlines
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|h[1-6]|li|tr|blockquote|pre|section|article)[^>]*>/gi, "\n")
    .replace(/<\/?(ul|ol|table|thead|tbody)[^>]*>/gi, "\n");

  // Extract link text with URL
  text = text.replace(/<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)");

  // Remove remaining tags
  text = text.replace(/<[^>]+>/g, "");

  // Decode common HTML entities
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");

  // Collapse whitespace
  text = text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .join("\n");

  // Collapse excessive newlines
  text = text.replace(/\n{3,}/g, "\n\n");

  return text;
}
