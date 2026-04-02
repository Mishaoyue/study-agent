/**
 * Lightweight terminal spinner with a 3-line stick-figure animation.
 */

type FigureFrame = [string, string, string];

const THINKING_FRAMES: FigureFrame[] = [
  ["  O", " /|\\", " / \\"],
  [" \\O", "  |\\", " / >"],
  ["  O/", " /| ", " < \\"],
  [" _O", "  |\\", " / \\"]
];

const HELPLESS_FRAME: FigureFrame = [
  "  O_",
  " /| ",
  " / \\"
];

const PANIC_FRAME: FigureFrame = [
  " _O_",
  "  | ",
  " / \\"
];

export class Spinner {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private frameIndex = 0;
  private message: string;
  private readonly stream: NodeJS.WriteStream;
  private hasRendered = false;
  private offset = 0;

  constructor(message: string, stream: NodeJS.WriteStream = process.stdout) {
    this.message = message;
    this.stream = stream;
  }

  start(): this {
    if (this.intervalId) return this;
    if (!this.stream.isTTY) {
      this.stream.write(`${this.message}...\n`);
      return this;
    }

    this.renderFrame();
    this.intervalId = setInterval(() => {
      this.renderFrame();
    }, 110);

    return this;
  }

  update(message: string): void {
    this.message = message;
  }

  stop(finalMessage?: string): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    if (this.stream.isTTY) {
      this.clearFrame();
      if (finalMessage) {
        this.stream.write(`${finalMessage}\n`);
      }
    }
  }

  succeed(message?: string): void {
    this.stop(message);
  }

  fail(message?: string): void {
    this.stop(this.formatStaticFrame(HELPLESS_FRAME, message ?? this.message));
  }

  timeout(message?: string): void {
    this.stop(this.formatStaticFrame(HELPLESS_FRAME, message ?? this.message));
  }

  panic(message?: string): void {
    this.stop(this.formatStaticFrame(PANIC_FRAME, message ?? this.message));
  }

  private renderFrame(): void {
    const frame = THINKING_FRAMES[this.frameIndex % THINKING_FRAMES.length];
    this.clearFrame();
    const indentedFrame = this.indentFrame(frame, this.offset);
    this.stream.write(this.formatStaticFrame(indentedFrame, this.message));
    this.frameIndex += 1;
    this.offset = (this.offset + 2) % 18;
    this.hasRendered = true;
  }

  private clearFrame(): void {
    if (!this.hasRendered || !this.stream.isTTY) {
      return;
    }
    this.stream.write("\x1b[3F");
    this.stream.write("\r\x1b[J");
    this.hasRendered = false;
  }

  private formatStaticFrame(frame: FigureFrame, message: string): string {
    return [
      frame[0],
      frame[1],
      `${frame[2]}  ${message}`
    ].join("\n");
  }

  private indentFrame(frame: FigureFrame, spaces: number): FigureFrame {
    const pad = " ".repeat(Math.max(0, spaces));
    return [
      `${pad}${frame[0]}`,
      `${pad}${frame[1]}`,
      `${pad}${frame[2]}`
    ];
  }
}
