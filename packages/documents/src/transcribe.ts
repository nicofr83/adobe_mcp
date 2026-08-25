import path from 'node:path';
import type Database from 'better-sqlite3';
import { checkRun, type Flag } from './plausibility.ts';
import { putLogEntry, refreshPageSpan, toLogEntries } from './logbook.ts';
import { PROSE_PROMPT, parseProseReply } from './prose.ts';
import { putPassage } from './store.ts';
import { TABLE_PROMPT, parseTableReply } from './table.ts';
import { transcribePage, type VisionClient } from './vision.ts';

export type Mode = 'prose' | 'table';

export interface PendingPage {
  readonly id: string;
  readonly documentId: string;
  readonly imagePath: string;
}

export interface PageOutcome {
  readonly pageId: string;
  readonly stored: number;
  readonly illegible: number;
  readonly flags: readonly Flag[];
  readonly error?: string;
}

export interface TranscribeOptions {
  readonly mode: Mode;
  readonly imagesRoot: string;
  readonly client?: VisionClient;
  readonly model?: string;
}

/**
 * Pages not yet ATTEMPTED in this mode.
 *
 * Keyed on the attempt, not on its output. Some pages carry nothing for a given
 * mode — a spread of pasted tickets and photographs with no ruled table, or a
 * table page with no free prose — and those legitimately store zero rows. A
 * resume that looked for zero rows would re-transcribe them on every run,
 * paying the API each time and never converging.
 *
 * A page whose call FAILED records no pass, so it does come back next run.
 */
export function pendingPages(db: Database.Database, mode: Mode, force = false): PendingPage[] {
  const sql = force
    ? 'SELECT id, documentId, imagePath FROM pages ORDER BY documentId, ordinal'
    : `SELECT p.id, p.documentId, p.imagePath FROM pages p
        WHERE NOT EXISTS (
          SELECT 1 FROM page_passes pp WHERE pp.pageId = p.id AND pp.mode = @mode)
        ORDER BY p.documentId, p.ordinal`;
  return db.prepare(sql).all(force ? {} : { mode }) as PendingPage[];
}

/** Records that a page was attempted in this mode, whatever it yielded. */
export function recordPass(
  db: Database.Database,
  pageId: string,
  mode: Mode,
  rows: number,
  illegible: number,
): void {
  db.prepare(
    `INSERT INTO page_passes(pageId, mode, rows, illegible, at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(pageId, mode) DO UPDATE SET
       rows = excluded.rows, illegible = excluded.illegible, at = excluded.at`,
  ).run(pageId, mode, rows, illegible);
}

export async function transcribeOne(
  db: Database.Database,
  page: PendingPage,
  opts: TranscribeOptions,
): Promise<PageOutcome> {
  const imagePath = path.join(opts.imagesRoot, page.imagePath);
  const prompt = opts.mode === 'prose' ? PROSE_PROMPT : TABLE_PROMPT;

  let reply: string;
  try {
    reply = await transcribePage(imagePath, prompt, {
      // exactOptionalPropertyTypes rejects `client: undefined` outright, so the
      // key itself must be left off rather than set to an undefined value —
      // same treatment as `model` just below it.
      ...(opts.client === undefined ? {} : { client: opts.client }),
      ...(opts.model === undefined ? {} : { model: opts.model }),
    });
  } catch (error) {
    // One page failing must not end the pass. Nothing was stored, so the page
    // stays pending and the next run retries it.
    return { pageId: page.id, stored: 0, illegible: 0, flags: [], error: String(error) };
  }

  try {
    return opts.mode === 'prose'
      ? storeProse(db, page, reply)
      : storeTable(db, page, reply);
  } catch (error) {
    return { pageId: page.id, stored: 0, illegible: 0, flags: [], error: String(error) };
  }
}

function storeProse(db: Database.Database, page: PendingPage, reply: string): PageOutcome {
  const result = parseProseReply(reply);
  const run = db.transaction(() => {
    // Clear this page's passages first. Ids are `<pageId>/<n>`, so an upsert
    // alone would leave orphans behind whenever a re-transcription returns fewer
    // paragraphs than the run before it — the same defect the HTML ingest hit,
    // where a shrinking document left five stale rows including the very
    // boilerplate the fix was meant to remove.
    db.prepare('DELETE FROM passages WHERE pageId = ?').run(page.id);
    result.paragraphs.forEach((text, i) => {
      putPassage(db, {
        id: `${page.id}/${String(i + 1).padStart(3, '0')}`,
        documentId: page.documentId,
        pageId: page.id,
        ordinal: i + 1,
        text,
        dateFrom: result.dateFrom,
        confidence: /\[illisible/u.test(text) ? 'uncertain' : 'transcribed',
      });
    });
  });
  run();
  recordPass(db, page.id, 'prose', result.paragraphs.length, result.illegible);
  return { pageId: page.id, stored: result.paragraphs.length, illegible: result.illegible, flags: [] };
}

function storeTable(db: Database.Database, page: PendingPage, reply: string): PageOutcome {
  const rows = parseTableReply(reply);
  // toLogEntries, not a row-by-row map: the date is written once per day and
  // every row below it carries only a time, so it must be carried forward across
  // the page. Page 24 has 26 fixes and 2 fully-dated cells.
  const entries = toLogEntries(rows, page.id);

  const run = db.transaction(() => {
    // Same reason as the prose path: ids are `<pageId>/<seq>`, so a re-run that
    // reads fewer rows would leave the tail behind — and refreshPageSpan would
    // then compute this page's span from fixes that are no longer on it.
    db.prepare('DELETE FROM log_entries WHERE pageId = ?').run(page.id);
    for (const e of entries) putLogEntry(db, e);
    refreshPageSpan(db, page.id);
  });
  run();

  // The flag reports; it does not discard. The check cannot know whether the
  // position, the time, or a row the model skipped is at fault.
  const flags = checkRun(entries.map((e) => ({
    id: e.id,
    at: e.time === null ? `${e.date}T12:00:00Z` : `${e.date}T${e.time}:00Z`,
    lat: e.latitude,
    lon: e.longitude,
  })));

  const illegible = entries.filter(
    (e) => e.fixConfidence === 'uncertain' || e.remarkConfidence === 'uncertain',
  ).length;
  recordPass(db, page.id, 'table', entries.length, illegible);
  return { pageId: page.id, stored: entries.length, illegible, flags };
}
