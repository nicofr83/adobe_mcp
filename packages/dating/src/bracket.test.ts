import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { placeTermsFor, windowForAlbum, yearsForAlbum } from './bracket.ts';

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
  it('names the reason for an album with no place in its name, without touching the db', () => {
    const db = fixture([]);
    expect(windowForAlbum(db, '1998-1999/1999')).toEqual({ window: null, reason: 'no-place-in-name' });
  });

  it('names the reason when no log entry mentions the album\'s place', () => {
    const db = fixture([
      { id: 'l1', date: '1999-08-04', latitude: 38.7, longitude: -9.1, remark: 'Departed Faial' },
    ]);
    expect(windowForAlbum(db, '1998-1999/1999-03 Lisboa Madere'))
      .toEqual({ window: null, reason: 'album-not-in-logbook' });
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
    const { window } = windowForAlbum(db, '1998-1999/1999-03 Lisboa Madere');
    expect(window).not.toBeNull();
    expect(window?.from).toBe(Date.parse('1999-08-04T08:00:00Z'));
    expect(window?.to).toBe(Date.parse('1999-08-08T18:00:00Z'));
    expect(window?.fixes.map((f) => f.id)).toEqual(['l1', 'l3']);
  });

  it('falls back to a one-hour window when the mentions bracket nothing wider', () => {
    // A stay whose mentions all carry the same clock time: first and last are
    // the same instant, so to <= from unless the fallback kicks in.
    const db = fixture([
      { id: 'l1', date: '1999-08-04', time: '08:00', latitude: 38.7, longitude: -9.1, placeName: 'Lisboa' },
      { id: 'l2', date: '1999-08-04', time: '08:00', latitude: 38.7, longitude: -9.1, placeName: 'Lisboa' },
      { id: 'l3', date: '1999-08-05', time: '08:00', latitude: 38.7, longitude: -9.1, placeName: 'Lisboa' },
    ]);
    const { window } = windowForAlbum(db, '1998-1999/1999-08 Lisboa');
    expect(window?.from).toBe(Date.parse('1999-08-04T08:00:00Z'));
    expect(window?.to).toBeGreaterThan(window?.from ?? 0);
  });
});

describe('yearsForAlbum', () => {
  it('reads the year off the album, which is the one part of the name that is a date', () => {
    // The album prefix is not a month and not a rank — but its first four digits
    // are a year, and the parent folder carries the range the year sits in.
    expect(yearsForAlbum('2000-2001/2000-09 Ste Lucie')).toEqual([2000, 2000]);
  });

  it('falls back to the parent range when the album itself names no year', () => {
    expect(yearsForAlbum('2000-2001/Union')).toEqual([2000, 2001]);
  });

  it('is null when nothing in the path is a year', () => {
    expect(yearsForAlbum('divers/Union')).toBeNull();
  });
});

describe('windowForAlbum, when the boat visited the same place twice', () => {
  // Three mentions over two days on each side: two real stays, a year and a half
  // apart, which is what the album year has to choose between.
  const twoVisits = () => fixture([
    { id: 'a1', date: '2000-09-03', time: '09:00', latitude: 14.0, longitude: -61.0, placeName: 'Ste Lucie' },
    { id: 'a2', date: '2000-09-04', time: '12:00', latitude: 14.1, longitude: -61.1, remark: 'Ste Lucie, mouillage' },
    { id: 'a3', date: '2000-09-05', time: '18:00', latitude: 14.2, longitude: -61.2, remark: 'départ Ste Lucie' },
    { id: 'b1', date: '2002-04-11', time: '10:00', latitude: 14.0, longitude: -61.0, remark: 'retour Ste Lucie' },
    { id: 'b2', date: '2002-04-12', time: '10:00', latitude: 14.0, longitude: -61.0, remark: 'Ste Lucie encore' },
    { id: 'b3', date: '2002-04-13', time: '10:00', latitude: 14.0, longitude: -61.0, remark: 'départ Ste Lucie' },
  ]);

  it('keeps only the visit the album is named for', () => {
    // Min-to-max over both visits spanned 1 588 days on the real data. A photo
    // placed anywhere inside four years is not dated at all.
    const { window: w } = windowForAlbum(twoVisits(), '2000-2001/2000-09 Ste Lucie');
    expect(w).not.toBeNull();
    expect((w!.to - w!.from) / 86400000).toBeLessThan(10);
    expect(w!.fixes.map((f) => f.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('picks the other visit for the album named after it', () => {
    const { window: w } = windowForAlbum(twoVisits(), '2002/2002-19 Ste Lucie');
    expect(w!.fixes.map((f) => f.id)).toEqual(['b1', 'b2', 'b3']);
  });

  it('splits a year into visits and takes the densest, not the whole year', () => {
    const db = fixture([
      { id: 'c0', date: '2000-01-30', latitude: 0, longitude: 0, remark: 'Union' },
      { id: 'c1', date: '2000-02-01', latitude: 1, longitude: 1, remark: 'Union' },
      { id: 'c5', date: '2000-02-02', latitude: 1, longitude: 1, remark: 'Union' },
      { id: 'c2', date: '2000-08-01', latitude: 2, longitude: 2, remark: 'Union' },
      { id: 'c3', date: '2000-08-03', latitude: 3, longitude: 3, remark: 'Union' },
      { id: 'c4', date: '2000-08-04', latitude: 4, longitude: 4, remark: 'Union' },
      { id: 'c6', date: '2000-08-05', latitude: 5, longitude: 5, remark: 'Union' },
    ]);
    const { window: w } = windowForAlbum(db, '2000-2001/2000-08 Union');
    expect(w!.fixes.map((f) => f.id)).toEqual(['c2', 'c3', 'c4', 'c6']);
  });
});

describe('windowForAlbum, on a passing mention rather than a stay', () => {
  it('refuses a single mention, which dates nothing, and says so', () => {
    // The album `2002-30 voyage en france` matched one remark — "Arrivée
    // Cumanagoto ~ Gilis en France" — and 43 photographs of a trip to France
    // were dated to an arrival in Venezuela. The word was there; the boat was not.
    const db = fixture([
      { id: 'x1', date: '2002-12-24', latitude: 10.4, longitude: -64.1,
        remark: 'Arrivée Cumanagoto ~ Gilis en France' },
    ]);
    expect(windowForAlbum(db, '2002/2002-30 voyage en france'))
      .toEqual({ window: null, reason: 'not-a-stay' });
  });

  it('refuses two mentions on one day, which is a passage and not a stay', () => {
    const db = fixture([
      { id: 'y1', date: '2001-04-03', time: '08:00', latitude: 10.6, longitude: -61.5, remark: 'Trinidad en vue' },
      { id: 'y2', date: '2001-04-03', time: '09:00', latitude: 10.7, longitude: -61.4, remark: 'mouillage Trinidad' },
    ]);
    expect(windowForAlbum(db, '2000-2001/2001-13 Trinidad Carnaval'))
      .toEqual({ window: null, reason: 'not-a-stay' });
  });

  it('accepts three mentions spread over more than one day', () => {
    const db = fixture([
      { id: 'z1', date: '2000-09-03', latitude: 14.0, longitude: -61.0, remark: 'Ste Lucie' },
      { id: 'z2', date: '2000-09-04', latitude: 14.1, longitude: -61.1, remark: 'Ste Lucie, mouillage' },
      { id: 'z3', date: '2000-09-05', latitude: 14.2, longitude: -61.2, remark: 'départ Ste Lucie' },
    ]);
    const { window: w } = windowForAlbum(db, '2000-2001/2000-09 Ste Lucie');
    expect(w).not.toBeNull();
    expect(w!.fixes).toHaveLength(3);
  });
});

describe('windowForAlbum, on an album the logbook cannot reach', () => {
  it('separates a period the book never covered from a place it never named', () => {
    // The logbook is Funiculi Funicula's and stops 24 December 2002. The
    // 2003 crossing on Funfun2 is in the web galleries, not in that book —
    // a distinction `album-not-in-logbook` would hide, and one that tells a
    // reader to go looking elsewhere rather than to reread the same pages.
    const db = fixture([
      { id: 'l1', date: '2002-12-22', latitude: 10.4, longitude: -64.1, remark: 'Diogene' },
      { id: 'l2', date: '2002-12-23', latitude: 10.5, longitude: -64.2, remark: 'Diogene' },
      { id: 'l3', date: '2002-12-24', latitude: 10.6, longitude: -64.3, remark: 'Diogene' },
    ]);
    expect(windowForAlbum(db, '2003-toCheck/2003-47 - Transat Diogene'))
      .toEqual({ window: null, reason: 'out-of-logbook-period' });
  });

  it('still brackets an album whose years overlap the book', () => {
    const db = fixture([
      { id: 'l1', date: '2002-12-22', latitude: 10.4, longitude: -64.1, remark: 'Diogene' },
      { id: 'l2', date: '2002-12-23', latitude: 10.5, longitude: -64.2, remark: 'Diogene' },
      { id: 'l3', date: '2002-12-24', latitude: 10.6, longitude: -64.3, remark: 'Diogene' },
    ]);
    const { window } = windowForAlbum(db, '2002/2002-47 - Transat Diogene');
    expect(window).not.toBeNull();
  });
});
