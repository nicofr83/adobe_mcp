import fs from 'node:fs';
import Database from 'better-sqlite3';

/** One screenshot of a manual should not outweigh a thousand photos in FTS ranking. */
const MAX_CAPTION = 4000;

/**
 * The colour word goes first because the cap truncates the tail. Behind 4000
 * characters of OCR it is the first thing lost, and a photo whose text happens
 * to be long would silently stop answering "the green ones" — a cheap one-word
 * signal dropped to make room for the 4000th character of a scanned manual.
 */
export function ftsCaption(ocrText: string, colorName: string | null): string {
  const flat = ocrText.replace(/\s+/gu, ' ').trim();
  const parts = [colorName ?? '', flat].filter((p) => p.length > 0);
  return parts.join(' ').slice(0, MAX_CAPTION);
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
/**
 * The one place the content store is opened for reading.
 *
 * Exported so a test can assert on the connection itself. Asserting that some
 * *other* read-only connection rejects writes proves nothing about this one — a
 * prior version of that test passed unchanged against a `loadContent` that
 * opened the store read-write and inserted a row.
 */
export function openContentReader(contentPath: string): Database.Database {
  return new Database(contentPath, { readonly: true, fileMustExist: true });
}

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
