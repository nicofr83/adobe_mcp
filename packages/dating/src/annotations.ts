import fs from 'node:fs';
import path from 'node:path';

/**
 * Four kinds, deliberately distinct because they mean different things.
 *
 * `correction` replaces a transcribed value. `addition` creates a fact written
 * nowhere. `arbitration` records which of two disagreeing sources wins.
 * `dating` asserts a date or place by hand. All four outrank machine output and
 * are never overwritten by a re-run.
 */
export type AnnotationKind = 'correction' | 'addition' | 'arbitration' | 'dating';

const KINDS: readonly AnnotationKind[] = ['correction', 'addition', 'arbitration', 'dating'];

export type TargetType = 'passage' | 'log_entry' | 'photo' | 'page';

export interface Annotation {
  readonly id: string;
  readonly at: string;
  readonly kind: AnnotationKind;
  readonly target: { readonly type: TargetType; readonly id: string | number };
  readonly field?: string;
  readonly value: unknown;
  readonly was?: unknown;
  readonly note?: string;
}

const FILE = 'annotations.jsonl';

/**
 * Reads every `.jsonl` in the directory.
 *
 * A malformed line THROWS, naming its file and line number. This directory is
 * the only irreplaceable data in the system — everything else is derivable by
 * re-running a pass — so a line that will not parse is a person's lost work,
 * not noise to skip quietly.
 */
export function readAnnotations(dir: string): Annotation[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  const out: Annotation[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.trim().length === 0) return;
      let parsed: Annotation;
      try {
        parsed = JSON.parse(line) as Annotation;
      } catch {
        throw new Error(`${file}:${i + 1} is not valid JSON: ${line.slice(0, 80)}`);
      }
      if (!KINDS.includes(parsed.kind)) {
        throw new Error(`${file}:${i + 1} has unknown kind ${JSON.stringify(parsed.kind)}`);
      }
      out.push(parsed);
    });
  }
  return out;
}

/** Append-only. Nothing in this codebase may rewrite an existing line. */
export function appendAnnotation(dir: string, annotation: Annotation): void {
  fs.mkdirSync(dir, { recursive: true });
  const existing = readAnnotations(dir);
  if (existing.some((a) => a.id === annotation.id)) {
    throw new Error(`annotation id ${annotation.id} already exists`);
  }
  fs.appendFileSync(path.join(dir, FILE), `${JSON.stringify(annotation)}\n`, 'utf8');
}
