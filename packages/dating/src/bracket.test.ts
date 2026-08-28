import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { windowForAlbum, yearsForAlbum } from './bracket.ts';
import type { Annotation } from './annotations.ts';

function documents(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE log_entries(id TEXT PRIMARY KEY, date TEXT, time TEXT,
    latitude REAL, longitude REAL, placeName TEXT, remark TEXT);`);
  return db;
}

describe('yearsForAlbum', () => {
  it('reads the year off the album, the one part of the name that is a date', () => {
    expect(yearsForAlbum('2000-2001/2000-07 Ste Lucie')).toEqual([2000, 2000]);
  });

  it('falls back to the parent range when the album itself names no year', () => {
    expect(yearsForAlbum('2000-2001/Ste Lucie')).toEqual([2000, 2001]);
  });

  it('is null when nothing in the path is a year', () => {
    expect(yearsForAlbum('divers/Ste Lucie')).toBeNull();
  });
});

describe('windowForAlbum', () => {
  let db: Database.Database;
  beforeEach(() => { db = documents(); });
  afterEach(() => { db.close(); });

  let n = 0;
  const fix = (date: string, lat: number, lon: number, time = '12:00'): void => {
    n += 1;
    db.prepare('INSERT INTO log_entries VALUES (?,?,?,?,?,?,?)')
      .run(`l${n}`, date, time, lat, lon, null, null);
  };
  /** Somewhere in the Caicos box, which the logbook never calls "TCI". */
  const caicos = (date: string): void => fix(date, 21.50, -72.91);
  /** Rodney Bay, Sainte-Lucie. */
  const steLucie = (date: string): void => fix(date, 14.07, -60.95);

  it('brackets a place the logbook names in words it never writes', () => {
    // The album says TCI. Five years of logbook say Turks, Caicos, Provo and
    // Grand Turk, so text matching returned nothing and left the album undated.
    // The positions were there the whole time.
    caicos('2002-03-14'); caicos('2002-03-14'); caicos('2002-03-14');

    const bracket = windowForAlbum(db, '2002/2002-24 TCI');
    expect(bracket.reason).toBeNull();
    expect(bracket.window?.from).toBe(Date.parse('2002-03-14T12:00:00Z'));
    expect(bracket.window?.fixes).toHaveLength(3);
  });

  it('hands back the candidate stays rather than choosing between them', () => {
    // The boat called at Sainte-Lucie twice in one year. Picking the fatter
    // cluster would hide the choice; naming both puts it, with the dates a
    // person needs to settle it in one gesture.
    for (const d of ['2000-07-11', '2000-07-14', '2000-07-17']) steLucie(d);
    for (const d of ['2000-10-02', '2000-10-03', '2000-10-04']) steLucie(d);

    const bracket = windowForAlbum(db, '2000-2001/2000-07 Ste Lucie');
    expect(bracket.reason).toBe('several-visits');
    expect(bracket.candidates).toEqual([
      { place: 'Sainte-Lucie', from: '2000-07-11', to: '2000-07-17', fixes: 3 },
      { place: 'Sainte-Lucie', from: '2000-10-02', to: '2000-10-04', fixes: 3 },
    ]);
  });

  it('separates a place off the boat\'s track from an album naming nowhere', () => {
    // Both come out undated, and the two are not the same problem: one needs a
    // person who knows when the aeroplane went, the other needs a better name.
    caicos('2002-03-14');
    fix('1999-03-02', 20.0, -40.0); // mid-Atlantic, inside no box — the book covers 1999
    expect(windowForAlbum(db, '1998-1999/1999-03 Maldives').reason).toBe('place-not-on-track');
    expect(windowForAlbum(db, '2000-2001/2000').reason).toBe('no-place-in-name');
  });

  it('refuses a stay thin enough to be a passing fix', () => {
    // One position inside the box is the boat going by. Spreading an album of
    // fifty photographs across that instant dates every one of them to a moment
    // the camera was probably not out.
    steLucie('2000-07-11'); steLucie('2000-07-14');
    expect(windowForAlbum(db, '2000-2001/2000-07 Ste Lucie').reason).toBe('not-a-stay');
  });

  it('spans a passage from the first named place to the second', () => {
    for (const d of ['2002-02-26', '2002-03-01', '2002-03-12']) fix(d, 18.44, -64.62);
    for (const d of ['2002-03-14', '2002-03-14', '2002-03-14']) caicos(d);

    const bracket = windowForAlbum(db, '2002/2002-05-BVI - Turk and Caicos');
    expect(bracket.reason).toBeNull();
    expect(bracket.window?.from).toBe(Date.parse('2002-02-26T12:00:00Z'));
    expect(bracket.window?.to).toBe(Date.parse('2002-03-14T12:00:00Z'));
  });

  it('refuses a passage when only one of its two ends can be pinned down', () => {
    // `2002-01 Venezuela - Martinique`: the book has a stay in one box and a
    // single fix in the other. Bracketing on the half that answered would date
    // the album to a stay that is not the crossing it is named for.
    for (const d of ['2002-04-13', '2002-05-01', '2002-05-26']) fix(d, 10.48, -64.69);
    fix('2002-01-03', 14.60, -61.00);

    expect(windowForAlbum(db, '2002/2002-01 Venezuela - Martinique').reason).toBe('not-a-stay');
  });

  it('refuses an album from years the logbook never covered', () => {
    caicos('2002-03-14');
    expect(windowForAlbum(db, '2003/2003-05 Keys Stephane').reason).toBe('out-of-logbook-period');
  });

  it('takes the stay a person chose over the question the boxes raised', () => {
    // The pass asked which of the two calls this album was; someone answered.
    // The answer is the whole point of raising the question, and it must beat
    // the machinery that could not decide — including the year filter, since a
    // person reading the photographs knows things the album name does not say.
    for (const d of ['2000-07-11', '2000-07-14', '2000-07-17']) steLucie(d);
    for (const d of ['2000-10-02', '2000-10-03', '2000-10-04']) steLucie(d);
    const chose: Annotation = {
      id: 'a1', at: '2026-08-28T12:00:00Z', kind: 'dating',
      target: { type: 'album', id: '2000-2001/2000-07 Ste Lucie' },
      value: { from: '2000-10-02', to: '2000-10-04' },
    };

    const bracket = windowForAlbum(db, '2000-2001/2000-07 Ste Lucie', [chose]);
    expect(bracket.reason).toBeNull();
    expect(bracket.window?.from).toBe(Date.parse('2000-10-02T12:00:00Z'));
    expect(bracket.window?.to).toBe(Date.parse('2000-10-04T12:00:00Z'));
    expect(bracket.window?.fixes).toHaveLength(3);
  });

  it('ignores a chosen stay written against a different album', () => {
    for (const d of ['2000-07-11', '2000-07-14', '2000-07-17']) steLucie(d);
    for (const d of ['2000-10-02', '2000-10-03', '2000-10-04']) steLucie(d);
    const elsewhere: Annotation = {
      id: 'a1', at: '2026-08-28T12:00:00Z', kind: 'dating',
      target: { type: 'album', id: '2002/2002-06 Bahamas' },
      value: { from: '2000-10-02', to: '2000-10-04' },
    };

    expect(windowForAlbum(db, '2000-2001/2000-07 Ste Lucie', [elsewhere]).reason)
      .toBe('several-visits');
  });

  it('keeps the stays of the album\'s own year and no others', () => {
    for (const d of ['2000-07-11', '2000-07-14', '2000-07-17']) steLucie(d);
    for (const d of ['2001-11-13', '2001-11-14', '2001-11-15']) steLucie(d);

    const bracket = windowForAlbum(db, '2000-2001/2000-07 Ste Lucie');
    expect(bracket.reason).toBeNull();
    expect(bracket.window?.to).toBe(Date.parse('2000-07-17T12:00:00Z'));
  });
});
