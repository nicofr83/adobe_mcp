import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { visitsInBox } from './visits.ts';
import type { Box } from './places.ts';

/** Saint Lucia, generous enough to hold Rodney Bay and Marigot. */
const STE_LUCIE: Box = [13.65, 14.15, -61.15, -60.85];

function documents(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE log_entries(id TEXT PRIMARY KEY, date TEXT, time TEXT,
    latitude REAL, longitude REAL, placeName TEXT, remark TEXT);`);
  return db;
}

describe('visitsInBox', () => {
  let db: Database.Database;
  beforeEach(() => { db = documents(); });
  afterEach(() => { db.close(); });

  const fix = (id: string, date: string, lat = 14.07, lon = -60.95): void => {
    db.prepare('INSERT INTO log_entries VALUES (?,?,?,?,?,?,?)')
      .run(id, date, '12:00', lat, lon, null, null);
  };
  const spans = (box: Box, years: [number, number] | null = null): string[] =>
    visitsInBox(db, box, years).map((v) => `${v.from}..${v.to}`);

  it('gathers fixes a few days apart into one stay', () => {
    fix('l1', '2000-07-11'); fix('l2', '2000-07-14'); fix('l3', '2000-07-17');
    expect(spans(STE_LUCIE)).toEqual(['2000-07-11..2000-07-17']);
  });

  it('splits stays that a long absence separates', () => {
    // The boat left and came back. One window spanning both would put a
    // photograph in the middle of an ocean it was never on.
    fix('l1', '2000-07-11'); fix('l2', '2000-07-17');
    fix('l3', '2001-11-14'); fix('l4', '2001-11-15');
    expect(spans(STE_LUCIE)).toEqual(['2000-07-11..2000-07-17', '2001-11-14..2001-11-15']);
  });

  it('ignores a fix outside the box however close in time', () => {
    fix('inside', '2000-07-11');
    fix('martinique', '2000-07-12', 14.6, -61.0);
    const [visit] = visitsInBox(db, STE_LUCIE, null);
    expect(visit?.fixes.map((f) => f.id)).toEqual(['inside']);
  });

  it('keeps only the stays inside the album years', () => {
    // A place the boat called at twice brackets to the span between the visits
    // unless the year narrows it. The year is the one part of an album name
    // that is a date rather than a guess.
    fix('l1', '2000-07-11'); fix('l2', '2000-07-17');
    fix('l3', '2001-11-14'); fix('l4', '2001-11-15');
    expect(spans(STE_LUCIE, [2000, 2000])).toEqual(['2000-07-11..2000-07-17']);
  });

  it('returns nothing for a box the logbook never entered', () => {
    fix('l1', '2000-07-11');
    expect(visitsInBox(db, [3.0, 7.2, 72.6, 73.8], null)).toEqual([]);
  });

  it('carries the fixes so a position can be interpolated between them', () => {
    fix('l1', '2000-07-11', 14.07, -60.95);
    fix('l2', '2000-07-17', 14.02, -60.98);
    const [visit] = visitsInBox(db, STE_LUCIE, null);
    expect(visit?.fixes).toHaveLength(2);
    expect(visit?.fixes[0]?.lat).toBe(14.07);
    expect(visit?.fixes[0]?.at).toBe(Date.parse('2000-07-11T12:00:00Z'));
  });
});
