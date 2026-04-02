import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

export class ConcurrentSessionService {
  private readonly lockPath: string;
  private readonly sessionId: string;

  constructor(baseDir: string, sessionId: string) {
    this.lockPath = join(baseDir, `${sessionId}.lock.json`);
    this.sessionId = sessionId;
  }

  async claim(): Promise<{ ok: boolean; detail: string }> {
    await mkdir(dirname(this.lockPath), { recursive: true });
    try {
      const existing = JSON.parse(await readFile(this.lockPath, "utf8")) as {
        pid?: number;
        claimedAt?: string;
      };
      return {
        ok: false,
        detail: `Session ${this.sessionId} is already claimed by pid ${existing.pid ?? "unknown"} since ${existing.claimedAt ?? "unknown"}.`
      };
    } catch {
      await writeFile(
        this.lockPath,
        JSON.stringify(
          {
            sessionId: this.sessionId,
            pid: process.pid,
            claimedAt: new Date().toISOString()
          },
          null,
          2
        ),
        "utf8"
      );
      return {
        ok: true,
        detail: `Session ${this.sessionId} claimed by pid ${process.pid}.`
      };
    }
  }

  async release(): Promise<void> {
    await unlink(this.lockPath).catch(() => {});
  }
}
