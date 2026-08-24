import { spawn, type ChildProcessByStdio } from 'node:child_process';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export type PassResult =
  | { readonly ok: true; readonly ocr: string; readonly lang: string | null;
      readonly blocks: number; readonly dhash: bigint;
      readonly r: number; readonly g: number; readonly b: number }
  | { readonly ok: false; readonly error: string };

interface RawLine {
  ok?: boolean; ocr?: string; lang?: string | null; blocks?: number;
  dhash?: string; r?: number; g?: number; b?: number; error?: string;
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
  return {
    ok: true,
    ocr: raw.ocr ?? '',
    lang: raw.lang ?? null,
    blocks: raw.blocks ?? 0,
    dhash: BigInt(`0x${raw.dhash ?? '0'}`),
    r: raw.r ?? 0, g: raw.g ?? 0, b: raw.b ?? 0,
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
  private queue: ((result: PassResult) => void)[] = [];

  constructor(binary: string) {
    this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = readline.createInterface({ input: this.child.stdout });
    this.lines.on('line', (line) => {
      this.queue.shift()?.(parsePassLine(line));
    });
    this.child.on('exit', () => {
      for (const resolve of this.queue) resolve({ ok: false, error: 'helper exited' });
      this.queue = [];
    });
  }

  run(path: string, thumb: string): Promise<PassResult> {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.child.stdin.write(`${JSON.stringify({ path, thumb })}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    this.lines.close();
  }
}
