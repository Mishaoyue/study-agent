import { homedir, platform, release } from "node:os";
import { env, pid, version } from "node:process";
import { getGitRoot } from "./worktree.js";

export type ShellInfo = {
  cwd: string;
  shell: string;
  platform: string;
  osRelease: string;
  nodeVersion: string;
  pid: number;
  term?: string;
  homeDir: string;
  gitRoot?: string | null;
};

export async function collectShellInfo(cwd: string): Promise<ShellInfo> {
  return {
    cwd,
    shell: env.SHELL ?? env.ComSpec ?? "unknown",
    platform: platform(),
    osRelease: release(),
    nodeVersion: version,
    pid,
    term: env.TERM,
    homeDir: homedir(),
    gitRoot: await getGitRoot(cwd)
  };
}

export function formatShellInfo(info: ShellInfo): string {
  return [
    "Environment",
    `cwd: ${info.cwd}`,
    `shell: ${info.shell}`,
    `platform: ${info.platform} ${info.osRelease}`,
    `node: ${info.nodeVersion}`,
    `pid: ${info.pid}`,
    `term: ${info.term ?? "unknown"}`,
    `home: ${info.homeDir}`,
    `git root: ${info.gitRoot ?? "(not a git repository)"}`
  ].join("\n");
}
