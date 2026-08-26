/**
 * Page spans for a prose document, from the days its passages name.
 *
 * The logbook fills `pages.startAt`/`endAt` from `log_entries`, one page at a
 * time, as each is transcribed. A narrative has no ruled lines and no position
 * column — what it has is a day written into the prose, which the transcription
 * already lifted into `passages.dateFrom`.
 *
 * A whole-document pass, and it has to be: 22 of the 103 pages of `Ma vie` name
 * no day at all, and the only thing that dates them is the page before.
 */
import type Database from 'better-sqlite3';

export interface ProseSpanCounts {
  /** Pages spanned by a day written on the page itself. */
  readonly dated: number;
  /** Pages that named none and took the day the page before them ended on. */
  readonly carried: number;
}

/**
 * Fills the span of every page of one document, carrying the day forward.
 *
 * **A page starts where the page before it ended.** The narrative does not
 * restart at the sheet: whatever page 12 is about happened between the last day
 * page 11 named and the last day page 12 names. Its own earliest date is only
 * the first day it happens to mention, which is not the same thing — the first
 * page is the only one where the two coincide, having nothing before it.
 *
 * A page that names no day at all takes the day before as both ends and is
 * marked `carried` — an inference, not a reading, and the two must not look
 * alike in the table. A page with nothing before it and no day of its own keeps
 * a null span: a guessed first day would be a day the document never claimed.
 *
 * `documentId` is required rather than optional. The logbook's spans come from
 * its own entries and carry positions with them; a pass over passages that
 * reached them would overwrite a fix with nothing.
 */
export function refreshProseSpans(db: Database.Database, documentId: string): ProseSpanCounts {
  const pages = db.prepare(
    `SELECT p.id,
            min(s.dateFrom) AS first,
            max(s.dateFrom) AS last
       FROM pages p
       LEFT JOIN passages s ON s.pageId = p.id AND s.dateFrom IS NOT NULL
      WHERE p.documentId = @documentId
      GROUP BY p.id
      ORDER BY p.ordinal`,
  ).all({ documentId }) as { id: string; first: string | null; last: string | null }[];

  const write = db.prepare(
    'UPDATE pages SET startAt = ?, endAt = ?, spanSource = ? WHERE id = ?',
  );
  let dated = 0, carried = 0;
  const run = db.transaction(() => {
    let previousEnd: string | null = null;
    for (const page of pages) {
      if (page.last !== null) {
        // The page before is the start. Its own earliest date is the fallback
        // for the first page of all, which has nothing behind it.
        write.run(previousEnd ?? page.first, page.last, 'passages', page.id);
        previousEnd = page.last;
        dated += 1;
        continue;
      }
      if (previousEnd === null) {
        write.run(null, null, null, page.id);
        continue;
      }
      // Both ends on the same day: the page continues that day, and nothing on
      // it says how far past it the writing went.
      write.run(previousEnd, previousEnd, 'carried', page.id);
      carried += 1;
    }
  });
  run();
  return { dated, carried };
}
