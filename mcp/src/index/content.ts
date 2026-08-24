import fs from 'node:fs';
import type Database from 'better-sqlite3';

/** One screenshot of a manual should not outweigh a thousand photos in FTS ranking. */
const MAX_CAPTION = 4000;

export function ftsCaption(ocrText: string, colorName: string | null): string {
  const flat = ocrText.replace(/\s+/gu, ' ').trim();
  const parts = [flat, colorName ?? ''].filter((p) => p.length > 0);
  return parts.join(' ').slice(0, MAX_CAPTION);
}

/**
 * Attaches the content store read-only, or reports that there is none.
 *
 * The index must build without it: content is expensive and optional, and a
 * fresh clone of this repo has to produce a working server before anyone has
 * run a three-hour pass.
 */
export function attachContent(db: Database.Database, contentPath: string): boolean {
  if (!fs.existsSync(contentPath)) return false;
  db.prepare('ATTACH DATABASE ? AS content').run(contentPath);
  return true;
}
