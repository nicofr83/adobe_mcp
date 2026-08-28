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

// `album` settles a whole album at once. `several-visits` is raised against the
// album — the boat called at the place twice and this album is one of the calls
// — so that is the thing a person decides about, and writing the same choice
// onto each of its photographs would repeat it without saying more.
const TARGET_TYPES = ['passage', 'log_entry', 'photo', 'page', 'album'] as const;

/** Derived from TARGET_TYPES, not hand-written beside it, so the two cannot drift apart. */
export type TargetType = (typeof TARGET_TYPES)[number];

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
      const where = `${file}:${i + 1}`;

      // A bare `null`, number or string is valid JSON but not a record. Caught
      // here so the reader gets `file:line`, not a TypeError from the first
      // field access — the whole point of this module is that a person editing
      // the file by hand is told exactly where they broke it.
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(`${where} is not an annotation object: ${line.slice(0, 80)}`);
      }

      // `kind` was the only field checked before this fix. `id`, `at` and `target`
      // are just as capable of silently addressing nothing — a typo'd target type
      // parses fine and points at no record, same failure mode `kind` guards
      // against. `value` is deliberately excluded: it is unknown by design, and
      // null/false/0 are legitimate corrected values, not absence.
      if (typeof parsed.id !== 'string' || parsed.id.length === 0) {
        throw new Error(`${where} has an invalid id (must be a non-empty string)`);
      }
      if (typeof parsed.at !== 'string' || parsed.at.length === 0) {
        throw new Error(`${where} has an invalid "at" (must be a non-empty string)`);
      }
      if (!KINDS.includes(parsed.kind)) {
        throw new Error(`${where} has unknown kind ${JSON.stringify(parsed.kind)}`);
      }
      const target: unknown = parsed.target;
      if (typeof target !== 'object' || target === null) {
        throw new Error(`${where} has an invalid target (must be an object)`);
      }
      const { type, id: targetId } = target as { type: unknown; id: unknown };
      if (!TARGET_TYPES.includes(type as TargetType)) {
        throw new Error(`${where} target has unknown type ${JSON.stringify(type)}`);
      }
      if (typeof targetId !== 'string' && typeof targetId !== 'number') {
        throw new Error(`${where} target has an invalid id (must be a string or number)`);
      }
      if (parsed.field !== undefined && typeof parsed.field !== 'string') {
        throw new Error(`${where} has an invalid field (must be a string when present)`);
      }
      if (parsed.note !== undefined && typeof parsed.note !== 'string') {
        throw new Error(`${where} has an invalid note (must be a string when present)`);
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
