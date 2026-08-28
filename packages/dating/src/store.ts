import type Database from 'better-sqlite3';
import type { Proposal } from './propose.ts';
import type { Unresolved } from './unresolved.ts';

/**
 * Brings a store written by an earlier pass up to the current schema.
 *
 * `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so
 * a column added later never reaches the database on disk and the first write
 * of it fails with `no such column` — on the machine holding the real data,
 * never in the tests. Idempotent by inspection, not by exception handling.
 */
export function migrate(store: Database.Database): void {
  const columns = (store.prepare("SELECT name FROM pragma_table_info('unresolved')")
    .all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes('candidates')) {
    store.exec('ALTER TABLE unresolved ADD COLUMN candidates TEXT');
  }
}

/**
 * Replaces the store's contents with one pass's verdicts.
 *
 * Both tables are emptied first, and that is the whole point. Upserting row by
 * row keeps every verdict the pass no longer reaches: after the cloud hierarchy
 * was reorganised, `unresolved` held 938 rows against the 495 the pass had just
 * written, 23 of them naming albums that no longer existed. A doubt nobody can
 * act on is worse than no doubt, because the interface shows it as work.
 *
 * Emptying is safe precisely because nothing human lives here — a hand decision
 * goes to `data/annotations/` and is read back on the next pass. If that ever
 * stops being true, this function is where it breaks.
 */
export function writeVerdicts(
  store: Database.Database,
  proposals: readonly Proposal[],
  doubts: readonly Unresolved[],
  now: string,
): void {
  const write = store.prepare(
    `INSERT INTO proposals(photoId, date, dateSource, latitude, longitude,
                           positionSource, evidence, spanHours, confidence, createdAt)
     VALUES (@photoId, @date, @dateSource, @latitude, @longitude,
             @positionSource, @evidence, @spanHours, @confidence, @createdAt)`,
  );
  const writeUnresolved = store.prepare(
    `INSERT INTO unresolved(photoId, albumPath, reason, candidates, createdAt)
     VALUES (@photoId, @albumPath, @reason, @candidates, @createdAt)`,
  );

  store.transaction(() => {
    store.prepare('DELETE FROM proposals').run();
    store.prepare('DELETE FROM unresolved').run();
    for (const p of proposals) {
      write.run({ ...p, evidence: JSON.stringify(p.evidence), createdAt: now });
    }
    for (const d of doubts) {
      writeUnresolved.run({
        ...d,
        candidates: d.candidates === null ? null : JSON.stringify(d.candidates),
        createdAt: now,
      });
    }
  })();
}
