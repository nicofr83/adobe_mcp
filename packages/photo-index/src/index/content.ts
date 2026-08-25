import fs from 'node:fs';
import { openContentReader } from '../content/store.ts';

/** One screenshot of a manual should not outweigh a thousand photos in FTS ranking. */
const MAX_OCR = 4000;

/**
 * The OCR text, flattened and capped, for its own FTS column.
 *
 * The colour word used to share this string and is now indexed under `caption`
 * instead: a search for text printed in a photo must not match its dominant
 * colour. While they were together, `inImage: "grey"` returned 24 056 photos —
 * three times the entire text-bearing corpus.
 */
export function ftsOcr(ocrText: string): string {
  return ocrText.replace(/\s+/gu, ' ').trim().slice(0, MAX_OCR);
}

export interface ContentCaption {
  readonly text: string;
  readonly colorName: string;
}

/**
 * Reads OCR text and dominant colour out of the content store, keyed by sha256.
 *
 * Opens its own read-only connection and closes it before returning, rather than
 * `ATTACH`ing onto the index build's read-write handle: an attached database rides
 * whatever mode the host connection has, so an `ATTACH` here would leave the store
 * just as writable as the index — an hour of compute this project will not spend
 * twice, sitting behind a connection that has no business writing to it.
 *
 * A missing store is a normal path — content is expensive and optional, and a
 * fresh clone of this repo has to produce a working server before anyone has run
 * a three-hour pass — so this returns null rather than throwing.
 */
export function loadContent(contentPath: string): Map<string, ContentCaption> | null {
  if (!fs.existsSync(contentPath)) return null;
  const db = openContentReader(contentPath);
  try {
    // The LEFT JOIN trusts ocr and visual to share their key set, which nothing in
    // the schema enforces (no foreign key) — it holds because Task 5 writes both
    // rows for a photo together, in one batch gated by the same result.ok.
    const rows = db
      .prepare(
        `SELECT o.sha256 AS sha256, o.text AS text, coalesce(v.colorName, '') AS colorName
           FROM ocr o LEFT JOIN visual v ON v.sha256 = o.sha256`,
      )
      .all() as { sha256: string; text: string; colorName: string }[];
    const out = new Map<string, ContentCaption>();
    for (const row of rows) out.set(row.sha256, { text: row.text, colorName: row.colorName });
    return out;
  } finally {
    db.close();
  }
}
