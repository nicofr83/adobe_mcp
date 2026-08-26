import path from 'node:path';
import type Database from 'better-sqlite3';
import { checkRun, type Flag } from './plausibility.ts';
import { putLogEntry, refreshPageSpan, toLogEntries } from './logbook.ts';
import { PROSE_PROMPT, parseProseReply } from './prose.ts';
import { putPassage } from './store.ts';
import { TABLE_PROMPT, parseTableReply, parseTableYear } from './table.ts';
import { transcribePage, type Effort, type VisionClient } from './vision.ts';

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
  /** Overrides EFFORT_BY_MODE below. */
  readonly effort?: Effort;
}

/**
 * How much thinking each mode is worth, measured on logbook p024.
 *
 * The ruled table is a reading task, not a reasoning one: at `medium` the model
 * stops thinking entirely, still returns all 30 rows with the same positions,
 * and costs $0.084 against $0.336 at the default.
 *
 * Prose is not the same task. At `medium` the same page turned an unreadable
 * speech bubble into `ON A VU CA MI ROUTE`; at the default it wrote
 * `ON A VU [illisible:2mots]`. Cheaper thinking buys a confident guess, and in
 * a family's own record a guess is worse than a marked gap.
 */
const EFFORT_BY_MODE: Record<Mode, Effort | undefined> = {
  table: 'medium',
  prose: undefined,
};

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
export function pendingPages(
  db: Database.Database,
  mode: Mode,
  force = false,
  documentId?: string,
): PendingPage[] {
  // `documentId` narrows the pass to one document. The ruled table is in the
  // logbook alone, so offering the 103 pages of `ma vie` to the table prompt
  // pays the API to be told, 103 times, that there is no table on the page.
  const only = documentId === undefined ? '' : ' AND p.documentId = @documentId';
  const sql = force
    ? `SELECT p.id, p.documentId, p.imagePath FROM pages p
        WHERE 1 = 1${only}
        ORDER BY p.documentId, p.ordinal`
    : `SELECT p.id, p.documentId, p.imagePath FROM pages p
        WHERE NOT EXISTS (
          SELECT 1 FROM page_passes pp WHERE pp.pageId = p.id AND pp.mode = @mode)${only}
        ORDER BY p.documentId, p.ordinal`;
  const params: Record<string, string> = {
    ...(force ? {} : { mode }),
    ...(documentId === undefined ? {} : { documentId }),
  };
  return db.prepare(sql).all(params) as PendingPage[];
}

/** Keeps the model's own words, so a later parser can be tried for free. */
export function putReply(
  db: Database.Database, pageId: string, mode: Mode, reply: string,
): void {
  db.prepare(
    `INSERT INTO page_replies(pageId, mode, reply, at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(pageId, mode) DO UPDATE SET reply = excluded.reply, at = excluded.at`,
  ).run(pageId, mode, reply);
}

/** What the model said for this page and mode, or null if it was never asked. */
export function storedReply(
  db: Database.Database, pageId: string, mode: Mode,
): string | null {
  const row = db.prepare(
    'SELECT reply FROM page_replies WHERE pageId = ? AND mode = ?',
  ).get(pageId, mode) as { reply: string } | undefined;
  return row?.reply ?? null;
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
  const effort = opts.effort ?? EFFORT_BY_MODE[opts.mode];

  let reply: string;
  try {
    reply = await transcribePage(imagePath, prompt, {
      // exactOptionalPropertyTypes rejects `client: undefined` outright, so the
      // key itself must be left off rather than set to an undefined value —
      // same treatment as `model` just below it.
      ...(opts.client === undefined ? {} : { client: opts.client }),
      ...(opts.model === undefined ? {} : { model: opts.model }),
      ...(effort === undefined ? {} : { effort }),
    });
  } catch (error) {
    // One page failing must not end the pass. Nothing was stored, so the page
    // stays pending and the next run retries it.
    return { pageId: page.id, stored: 0, illegible: 0, flags: [], error: String(error) };
  }

  // Before parsing, not after: an unparseable reply is precisely the one a later
  // parser will handle, and precisely the one worth not paying for twice.
  putReply(db, page.id, opts.mode, reply);

  return applyReply(db, page.id, opts.mode, reply);
}

/**
 * Stores a reply the model has already given.
 *
 * The half of the pass that costs nothing. Splitting it out is what makes a
 * parser fix free: `reparse` walks page_replies and calls this, and the same
 * code runs whether the words arrived a second ago or a month ago.
 */
export function applyReply(
  db: Database.Database,
  pageId: string,
  mode: Mode,
  reply: string,
): PageOutcome {
  const page = db.prepare(
    'SELECT id, documentId, imagePath FROM pages WHERE id = ?',
  ).get(pageId) as PendingPage | undefined;
  if (page === undefined) {
    return { pageId, stored: 0, illegible: 0, flags: [], error: `no such page: ${pageId}` };
  }
  try {
    return mode === 'prose' ? storeProse(db, page, reply) : storeTable(db, page, reply);
  } catch (error) {
    return { pageId, stored: 0, illegible: 0, flags: [], error: String(error) };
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

/**
 * The day the sheet before this one ended on.
 *
 * Page 21 reads 27 ruled lines and writes the year on none of them — not in the
 * table, not in the margin, nowhere the model can see it. A ship's log is
 * chronological and page 20 ends in November 1999, so the year is not in doubt;
 * it is simply not on that sheet of paper. Used only after the page's own
 * evidence is exhausted.
 *
 * The last row of the nearest earlier page, and **not** `MAX(date)` over every
 * earlier page. The maximum is a ratchet: page 27 carries a December 2002 cell
 * among rows that are otherwise January, page 28 ends in January 2000, and page
 * 29 opens with times alone. The maximum handed page 29 that December date,
 * page 29 then became the maximum for page 34, and so on down the book — 45
 * entries across seven pages dated 2002-12-24, a day written on none of them,
 * carrying the Turks and Caicos passage of March 2002 with them. Reading the
 * previous page instead lets a wrong date fall out again on the next sheet that
 * writes its own; the maximum could only ever move forward.
 *
 * `ordinal DESC, seq DESC` rather than the immediately preceding ordinal: a page
 * that failed to parse, or holds prose and no table, has no entries at all, and
 * the day still carries across it.
 */
function dateFromEarlierPages(db: Database.Database, pageId: string): string | null {
  const row = db.prepare(
    `SELECT l.date FROM log_entries l
       JOIN pages p ON p.id = l.pageId
      WHERE p.documentId = (SELECT documentId FROM pages WHERE id = @pageId)
        AND p.ordinal < (SELECT ordinal FROM pages WHERE id = @pageId)
      ORDER BY p.ordinal DESC, l.seq DESC
      LIMIT 1`,
  ).get({ pageId }) as { date: string | null } | undefined;
  return row?.date ?? null;
}

function storeTable(db: Database.Database, page: PendingPage, reply: string): PageOutcome {
  const rows = parseTableReply(reply);
  // toLogEntries, not a row-by-row map: the date is written once per day and
  // every row below it carries only a time, so it must be carried forward across
  // the page. Page 24 has 26 fixes and 2 fully-dated cells. The year is often
  // written nowhere in the table — page 3 carries it on a pasted Expo'98
  // sticker — so the model reports it separately and it is used as a fallback.
  const before = dateFromEarlierPages(db, page.id);
  const entries = toLogEntries(
    rows, page.id,
    parseTableYear(reply) ?? (before === null ? null : Number(before.slice(0, 4))),
    before,
  );

  // Rows read but none datable. Storing that as a pass would record the page as
  // read-and-empty and never offer it again, losing 20 transcribed lines that
  // were paid for. Throwing leaves the page pending for the next run.
  if (rows.length > 0 && entries.length === 0) {
    throw new Error(
      `${rows.length} rows read but none could be dated — no year on the page, ` +
      'and none in the reply',
    );
  }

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
