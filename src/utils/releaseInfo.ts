import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export type ReleaseInfo = {
  name: string;
  version: string;
  projectRoot: string;
  entrypoint: string;
};

export async function collectReleaseInfo(projectRoot: string): Promise<ReleaseInfo> {
  const packagePath = resolve(projectRoot, "package.json");
  try {
    const content = await readFile(packagePath, "utf8");
    const parsed = JSON.parse(content) as {
      name?: string;
      version?: string;
    };
    return {
      name: parsed.name ?? "clean-agent-standalone",
      version: parsed.version ?? "0.0.0",
      projectRoot,
      entrypoint: resolve(projectRoot, "dist/index.js")
    };
  } catch {
    return {
      name: "clean-agent-standalone",
      version: "0.0.0",
      projectRoot,
      entrypoint: resolve(projectRoot, "dist/index.js")
    };
  }
}

export function formatReleaseInfo(info: ReleaseInfo): string {
  return [
    "Release",
    `name: ${info.name}`,
    `version: ${info.version}`,
    `project root: ${info.projectRoot}`,
    `entrypoint: ${info.entrypoint}`
  ].join("\n");
}
