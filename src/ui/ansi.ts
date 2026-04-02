/**
 * Lightweight ANSI terminal helpers — no dependencies.
 */

const ESC = "\x1b[";

// --- Colors ---

export const color = {
  reset: `${ESC}0m`,
  bold: `${ESC}1m`,
  dim: `${ESC}2m`,
  italic: `${ESC}3m`,
  underline: `${ESC}4m`,

  // Foreground
  red: `${ESC}31m`,
  green: `${ESC}32m`,
  yellow: `${ESC}33m`,
  blue: `${ESC}34m`,
  magenta: `${ESC}35m`,
  cyan: `${ESC}36m`,
  white: `${ESC}37m`,
  gray: `${ESC}90m`,

  // Background
  bgRed: `${ESC}41m`,
  bgGreen: `${ESC}42m`,
  bgYellow: `${ESC}43m`,
  bgBlue: `${ESC}44m`
};

export function styled(text: string, ...styles: string[]): string {
  if (!process.stdout.isTTY) return text;
  return styles.join("") + text + color.reset;
}

// Convenience helpers
export const bold = (s: string) => styled(s, color.bold);
export const dim = (s: string) => styled(s, color.dim);
export const red = (s: string) => styled(s, color.red);
export const green = (s: string) => styled(s, color.green);
export const yellow = (s: string) => styled(s, color.yellow);
export const blue = (s: string) => styled(s, color.blue);
export const cyan = (s: string) => styled(s, color.cyan);
export const gray = (s: string) => styled(s, color.gray);
export const magenta = (s: string) => styled(s, color.magenta);
