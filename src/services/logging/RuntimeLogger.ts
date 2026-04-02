import { mkdir, appendFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type RuntimeLogEvent = {
  type: string;
  message: string;
  timestamp?: string;
  data?: Record<string, unknown>;
};

export class RuntimeLogger {
  private readonly path: string;

  constructor(baseDir: string) {
    this.path = join(baseDir, "runtime.log");
  }

  async log(event: RuntimeLogEvent): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const payload = {
      ...event,
      timestamp: event.timestamp ?? new Date().toISOString()
    };
    await appendFile(this.path, `${JSON.stringify(payload)}\n`, "utf8");
  }

  getPath(): string {
    return this.path;
  }

  async readRecent(limit = 20): Promise<RuntimeLogEvent[]> {
    try {
      const content = await readFile(this.path, "utf8");
      return content
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line) as RuntimeLogEvent)
        .slice(-Math.max(1, limit));
    } catch {
      return [];
    }
  }

  async formatRecent(limit = 20): Promise<string> {
    const events = await this.readRecent(limit);
    if (events.length === 0) {
      return "Runtime Log\n  No runtime events recorded yet.";
    }

    return [
      `Runtime Log (${events.length} event${events.length === 1 ? "" : "s"})`,
      ...events.map(event => {
        const head = `${event.timestamp ?? "unknown"} | ${event.type} | ${event.message}`;
        const data =
          event.data && Object.keys(event.data).length > 0
            ? ` | data=${JSON.stringify(event.data)}`
            : "";
        return `  ${head}${data}`;
      })
    ].join("\n");
  }
}
