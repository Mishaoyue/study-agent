import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

export type OutputStyle = {
  name: string;
  prompt: string;
};

export class OutputStyleLoader {
  async loadFromDirectory(dir: string): Promise<OutputStyle[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    const styles: OutputStyle[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) {
        continue;
      }

      const path = join(dir, entry.name);
      try {
        const prompt = (await readFile(path, "utf8")).trim();
        if (!prompt) {
          continue;
        }
        styles.push({
          name: basename(entry.name, ".md"),
          prompt
        });
      } catch {
        // ignore malformed style files
      }
    }

    return styles.sort((left, right) => left.name.localeCompare(right.name));
  }
}
