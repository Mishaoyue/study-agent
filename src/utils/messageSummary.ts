import type { ChatMessage } from "../types.js";

export type MessageSummary = {
  total: number;
  byRole: Record<string, number>;
  latestUser?: string;
  latestAssistant?: string;
  recentTools: string[];
  timeRange?: {
    first: string;
    last: string;
  };
};

export function summarizeMessages(messages: ChatMessage[]): MessageSummary {
  const byRole: Record<string, number> = {};
  for (const message of messages) {
    byRole[message.role] = (byRole[message.role] ?? 0) + 1;
  }

  const latestUser = [...messages]
    .reverse()
    .find(message => message.role === "user")?.content;
  const latestAssistant = [...messages]
    .reverse()
    .find(message => message.role === "assistant")?.content;
  const recentTools = Array.from(
    new Set(
      messages
        .filter(message => message.role === "tool")
        .map(message => message.name ?? "tool")
        .slice(-5)
    )
  );

  return {
    total: messages.length,
    byRole,
    latestUser: latestUser ? compactPreview(latestUser) : undefined,
    latestAssistant: latestAssistant ? compactPreview(latestAssistant) : undefined,
    recentTools,
    timeRange:
      messages.length > 0
        ? {
            first: messages[0].timestamp,
            last: messages[messages.length - 1].timestamp
          }
        : undefined
  };
}

export function formatMessageSummary(messages: ChatMessage[]): string {
  const summary = summarizeMessages(messages);
  if (summary.total === 0) {
    return "Conversation Summary\n  No messages yet.";
  }

  const roleCounts = Object.entries(summary.byRole)
    .map(([role, count]) => `${role}=${count}`)
    .join(", ");

  return [
    "Conversation Summary",
    `Messages: ${summary.total}`,
    `Roles: ${roleCounts}`,
    summary.timeRange
      ? `Window: ${summary.timeRange.first} -> ${summary.timeRange.last}`
      : "",
    summary.recentTools.length > 0
      ? `Recent tools: ${summary.recentTools.join(", ")}`
      : "Recent tools: none",
    `Latest user: ${summary.latestUser ?? "none"}`,
    `Latest assistant: ${summary.latestAssistant ?? "none"}`
  ]
    .filter(Boolean)
    .join("\n");
}

function compactPreview(value: string, maxLength = 160): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLength - 3)}...`;
}
