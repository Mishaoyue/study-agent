/**
 * Lightweight terminal markdown renderer using ANSI codes.
 * Handles the most common markdown patterns for agent output.
 */

import { bold, cyan, dim, gray, green, yellow } from "./ansi.js";

export function renderMarkdown(text: string): string {
  if (!process.stdout.isTTY) return text;

  const lines = text.split("\n");
  const result: string[] = [];
  let inCodeBlock = false;
  let codeBlockLang = "";

  for (const line of lines) {
    // Code block boundaries
    if (line.trimStart().startsWith("```")) {
      if (!inCodeBlock) {
        codeBlockLang = line.trim().slice(3).trim();
        const label = codeBlockLang ? dim(`─── ${codeBlockLang} ───`) : dim("───");
        result.push(label);
        inCodeBlock = true;
      } else {
        result.push(dim("───"));
        inCodeBlock = false;
        codeBlockLang = "";
      }
      continue;
    }

    // Inside code block — render verbatim with dim
    if (inCodeBlock) {
      result.push(gray(line));
      continue;
    }

    // Headers
    if (line.startsWith("### ")) {
      result.push(bold(yellow(line.slice(4))));
      continue;
    }
    if (line.startsWith("## ")) {
      result.push(bold(cyan(line.slice(3))));
      continue;
    }
    if (line.startsWith("# ")) {
      result.push(bold(green(line.slice(2))));
      continue;
    }

    // Horizontal rule
    if (/^-{3,}$/.test(line.trim()) || /^\*{3,}$/.test(line.trim())) {
      result.push(dim("─".repeat(40)));
      continue;
    }

    // Bullet lists
    if (/^\s*[-*]\s/.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      const content = line.replace(/^\s*[-*]\s/, "");
      result.push(`${indent}${dim("•")} ${renderInline(content)}`);
      continue;
    }

    // Numbered lists
    if (/^\s*\d+\.\s/.test(line)) {
      const match = line.match(/^(\s*)(\d+)\.\s(.*)/);
      if (match) {
        result.push(`${match[1]}${dim(match[2] + ".")} ${renderInline(match[3])}`);
        continue;
      }
    }

    // Blockquote
    if (line.startsWith("> ")) {
      result.push(dim("│ ") + renderInline(line.slice(2)));
      continue;
    }

    // Regular paragraph
    result.push(renderInline(line));
  }

  return result.join("\n");
}

/**
 * Render inline markdown: bold, italic, code, links.
 */
function renderInline(text: string): string {
  if (!process.stdout.isTTY) return text;

  return text
    // Bold
    .replace(/\*\*(.+?)\*\*/g, (_, p1: string) => bold(p1))
    // Italic (underscore or single asterisk)
    .replace(/(?<!\w)_(.+?)_(?!\w)/g, (_, p1: string) => dim(p1))
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, (_, p1: string) => dim(p1))
    // Inline code
    .replace(/`([^`]+)`/g, (_, p1: string) => cyan(p1))
    // Links [text](url)
    .replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      (_, text: string, url: string) => `${text} ${dim(`(${url})`)}`
    );
}
