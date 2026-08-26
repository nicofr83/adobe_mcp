import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { placeTermsFor, windowForAlbum } from './bracket.ts';

/**
 * Only the columns `windowForAlbum` actually queries — not the full
 * `log_entries` table from `packages/documents`, which this package has no
 * dependency on and cannot import across the package boundary.
 */
function fixture(rows: {
  id: string;
  date: string;
  time?: string;
  latitude?: number;
  longitude?: number;
  remark?: string;
  placeName?: string;
}[]): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE log_entries(
      id TEXT PRIMARY KEY, date TEXT NOT NULL, time TEXT,
      latitude REAL, longitude REAL, remark TEXT, placeName TEXT
    );
  `);
  const insert = db.prepare(
    `INSERT INTO log_entries(id, date, time, latitude, longitude, remark, placeName)
     VALUES (@id, @date, @time, @latitude, @longitude, @remark, @placeName)`,
  );
  for (const r of rows) {
    insert.run({
      id: r.id, date: r.date, time: r.time ?? null,
      latitude: r.latitude ?? null, longitude: r.longitude ?? null,
      remark: r.remark ?? null, placeName: r.placeName ?? null,
    });
  }
  return db;
}

describe('placeTermsFor', () => {
  it('pulls place names out of an album path, dropping the date prefix', () => {
    expect(placeTermsFor('1998-1999/1999-03 Lisboa Madere')).toEqual(['lisboa', 'madere']);
  });

  it('ignores the numeric prefix, which is not a month', () => {
    // 1999-03 Lisboa Madere is leg 3, in September. 1999-01 Maldives (mars) is
    // prefixed 01 while its own name says March. The prefix is not evidence.
    expect(placeTermsFor('1998-1999/1999-01 Maldives (mars)')).toEqual(['maldives', 'mars']);
  });

  it('drops words too short or too common to identify a place', () => {
    expect(placeTermsFor('2003-toCheck/2003-47 - Transat Diogene')).toEqual(['transat', 'diogene']);
  });

  it('returns nothing for an album with no place in its name', () => {
    expect(placeTermsFor('1998-1999/1999')).toEqual([]);
  });
});

describe('windowForAlbum', () => {
  it('returns null for an album with no place in its name, without touching the db', () => {
    const db = fixture([]);
    expect(windowForAlbum(db, '1998-1999/1999')).toBeNull();
  });

  it('returns null when no log entry mentions the album\'s place', () => {
    const db = fixture([
      { id: 'l1', date: '1999-08-04', latitude: 38.7, longitude: -9.1, remark: 'Departed Faial' },
    ]);
    expect(windowForAlbum(db, '1998-1999/1999-03 Lisboa Madere')).toBeNull();
  });

  it('brackets the window between the first and last matching entry, and excludes entries with no coordinate from the fixes', () => {
    const db = fixture([
      { id: 'l1', date: '1999-08-04', time: '08:00', latitude: 38.7, longitude: -9.1, remark: 'Arrived Lisboa' },
      // Mentions the place but carries no fix — must bound the window (it is
      // the earliest/latest matching remark) without becoming interpolation evidence.
      { id: 'l2', date: '1999-08-06', remark: 'Ashore in Lisboa, no position taken' },
      { id: 'l3', date: '1999-08-08', time: '18:00', latitude: 39.6, longitude: -8.9, placeName: 'Madere' },
      // Outside the matched span entirely — not a fix even though it has a coordinate.
      { id: 'l4', date: '1999-08-20', latitude: 40.0, longitude: -8.0, remark: 'Somewhere else' },
    ]);
    const window = windowForAlbum(db, '1998-1999/1999-03 Lisboa Madere');
    expect(window).not.toBeNull();
    expect(window?.from).toBe(Date.parse('1999-08-04T08:00:00Z'));
    expect(window?.to).toBe(Date.parse('1999-08-08T18:00:00Z'));
    expect(window?.fixes.map((f) => f.id)).toEqual(['l1', 'l3']);
  });

  it('falls back to a one-hour window when a single matching entry brackets nothing wider', () => {
    // Only one entry mentions the place, so first and last are the same row and
    // both carry the same time — to <= from unless the fallback kicks in.
    const db = fixture([
      { id: 'l1', date: '1999-08-04', time: '08:00', latitude: 38.7, longitude: -9.1, placeName: 'Lisboa' },
    ]);
    const window = windowForAlbum(db, '1998-1999/1999-03 Lisboa Madere');
    expect(window?.from).toBe(Date.parse('1999-08-04T08:00:00Z'));
    expect(window?.to).toBe((window?.from ?? 0) + 3.6e6);
  });
});
