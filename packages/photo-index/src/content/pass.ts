import { spawn, type ChildProcessByStdio } from 'node:child_process';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export type PassResult =
  | { readonly ok: true; readonly ocr: string; readonly lang: string | null;
      readonly blocks: number; readonly dhash: bigint;
      readonly r: number; readonly g: number; readonly b: number;
      readonly thumbError?: string }
  | { readonly ok: false; readonly error: string };

interface RawLine {
  ok?: boolean; ocr?: string; lang?: string | null; blocks?: number;
  dhash?: string; r?: number; g?: number; b?: number;
  error?: string; thumbError?: string;
}

/** dhash arrives as 16 hex chars because JSON numbers cannot hold 64 bits exactly. */
export function parsePassLine(line: string): PassResult {
  let raw: RawLine;
  try {
    raw = JSON.parse(line) as RawLine;
  } catch {
    return { ok: false, error: `unparseable helper output: ${line.slice(0, 80)}` };
  }
  if (raw.ok !== true) return { ok: false, error: raw.error ?? 'helper reported failure' };

  // Inside the try, not after it: BigInt() throws a SyntaxError on a malformed
  // hex string, and this function is called from a readline 'line' handler,
  // where an escaping throw kills the process past any caller's try/finally.
  // A bad line must degrade to a failed photo, never take the pass down.
  let dhash: bigint;
  try {
    dhash = BigInt(`0x${raw.dhash ?? '0'}`);
  } catch {
    return { ok: false, error: `unreadable dhash: ${String(raw.dhash).slice(0, 32)}` };
  }

  return {
    ok: true,
    ocr: raw.ocr ?? '',
    lang: raw.lang ?? null,
    blocks: raw.blocks ?? 0,
    dhash,
    r: raw.r ?? 0, g: raw.g ?? 0, b: raw.b ?? 0,
    ...(raw.thumbError === undefined ? {} : { thumbError: raw.thumbError }),
  };
}

const HUES: readonly (readonly [number, string])[] = [
  [15, 'red'], [45, 'orange'], [70, 'yellow'], [160, 'green'],
  [200, 'cyan'], [260, 'blue'], [320, 'magenta'], [360, 'red'],
];

/** Names a colour so a person can ask for "the yellow ones" without knowing RGB. */
export function colorName(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 25) {
    if (max > 200) return 'white';
    if (max < 60) return 'black';
    return 'grey';
  }
  let hue: number;
  if (max === r) hue = ((g - b) / delta) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;
  if (hue < 0) hue += 360;
  return HUES.find(([bound]) => hue <= bound)?.[1] ?? 'red';
}

/** Normal photos answer in ~80ms; the 766 pre-decoded raws can be 50-megapixel PNGs and slower. */
const DEFAULT_TIMEOUT_MS = 120_000;

interface PendingRequest {
  readonly resolve: (result: PassResult) => void;
  readonly timer: NodeJS.Timeout;
}

/**
 * One long-lived helper process.
 *
 * Spawning per image would cost about an hour of pure process startup over this
 * library — the same trap phase 1 avoided by batching exiftool.
 */
export class ContentPass {
  // stderr is 'inherit', not piped, so it types as null, not Readable — hence
  // ChildProcessByStdio<..., null> rather than the all-piped ...WithoutNullStreams.
  private readonly child: ChildProcessByStdio<Writable, Readable, null>;
  private readonly lines: readline.Interface;
  private readonly timeoutMs: number;
  private queue: PendingRequest[] = [];
  // Once false, run() never touches stdin again. Without this a write after the
  // child has already died either fails silently (promise never settles) or
  // throws EPIPE as an unhandled 'error' outside any catchable stack — both
  // reproduced against the real helper crashing mid-batch.
  private _alive = true;

  /** True until the helper dies or a request times out; false forever after. */
  get alive(): boolean {
    return this._alive;
  }

  constructor(binary: string, timeoutMs: number = DEFAULT_TIMEOUT_MS) {
    this.timeoutMs = timeoutMs;
    this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });

    // A write after the child is already gone surfaces as an 'error' event
    // (EPIPE) rather than a thrown exception, on both the process and the stream.
    this.child.on('error', (err) => this.fail(`helper process error: ${err.message}`));
    this.child.stdin.on('error', (err) => this.fail(`helper stdin error: ${err.message}`));
    this.child.on('exit', () => this.fail('helper exited'));

    this.lines = readline.createInterface({ input: this.child.stdout });
    this.lines.on('line', (line) => {
      const pending = this.queue.shift();
      if (!pending) {
        // The binary answers one line per request line, so this should never
        // fire. If it does, that is a desync worth knowing about over an
        // unattended run rather than a line to swallow.
        process.stderr.write(`contentpass: response with nothing pending, dropped: ${line.slice(0, 120)}\n`);
        return;
      }
      clearTimeout(pending.timer);
      pending.resolve(parsePassLine(line));
    });
  }

  /** Marks the helper dead and settles every request still waiting, with the same message. */
  private fail(message: string): void {
    if (!this._alive) return;
    this._alive = false;
    for (const pending of this.queue) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: message });
    }
    this.queue = [];
  }

  run(path: string, thumb: string): Promise<PassResult> {
    if (!this._alive) return Promise.resolve({ ok: false, error: 'helper exited' });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        // Responses are paired to requests by queue position, not by id. A reply
        // that arrived after this deadline would attach itself to whatever is
        // sent next and silently mis-attribute every result after it — so a
        // helper that missed one response can no longer be trusted to stay
        // aligned, and the only safe move is to end it.
        this.fail(`timed out after ${this.timeoutMs}ms`);
        this.child.kill();
      }, this.timeoutMs);
      this.queue.push({ resolve, timer });
      this.child.stdin.write(`${JSON.stringify({ path, thumb })}\n`);
    });
  }

  close(): void {
    this.fail('helper closed');
    this.lines.close();
    this.child.stdin.end();
    this.child.kill();
  }
}
