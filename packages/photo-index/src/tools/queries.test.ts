import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { getPhoto, searchPhotos } from './queries.ts';

/**
 * Two photos that separate the two questions a word can ask.
 *
 * `dish` sits in a folder called "Gigi Recettes" but the picture holds no text.
 * `page` sits elsewhere and the word is printed in the image. Asking for
 * "recette" over everything must return both; asking for it *in the image* must
 * return only the second.
 */
let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE photos(
      id INTEGER PRIMARY KEY, path TEXT, folder TEXT, albumPath TEXT, groupName TEXT,
      year INTEGER, month INTEGER, day INTEGER, sequence INTEGER,
      rating INTEGER, aestheticsScore INTEGER, city TEXT, country TEXT);
    CREATE TABLE photo_people(photoId INTEGER, personId INTEGER, x REAL, y REAL, w REAL, h REAL);
    CREATE TABLE photo_tags(photoId INTEGER, tagId INTEGER, confidence INTEGER);
    CREATE TABLE tags(id INTEGER PRIMARY KEY, name TEXT, kind TEXT);
    CREATE TABLE albums(id INTEGER PRIMARY KEY, path TEXT);
    CREATE TABLE photo_albums(photoId INTEGER, albumId INTEGER);
    CREATE TABLE photo_proposals(
      photoId INTEGER PRIMARY KEY, date TEXT NOT NULL, dateSource TEXT NOT NULL,
      latitude REAL, longitude REAL, positionSource TEXT, evidence TEXT NOT NULL,
      spanHours REAL, confidence TEXT NOT NULL);
    CREATE TABLE photo_doubts(
      photoId INTEGER PRIMARY KEY, albumPath TEXT NOT NULL, reason TEXT NOT NULL);
    CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT);
    CREATE VIRTUAL TABLE photos_fts USING fts5(
      path, groupName, albumPath, place, people, tags, caption, ocr,
      content='', tokenize='unicode61 remove_diacritics 2');
  `);
  db.prepare('INSERT INTO photos(id, path, albumPath) VALUES (1, ?, ?)')
    .run('/x/Gigi Recettes/dish.jpg', 'Gigi Recettes');
  db.prepare('INSERT INTO photos(id, path, albumPath) VALUES (2, ?, ?)')
    .run('/x/Nico Ipad/page.jpg', 'Nico Ipad');
  const fts = db.prepare(
    'INSERT INTO photos_fts(rowid, path, groupName, albumPath, place, people, tags, caption, ocr) ' +
      "VALUES (?, ?, '', ?, '', '', '', ?, ?)",
  );
  //                                          caption (title/desc/colour) | ocr
  fts.run(1, '/x/Gigi Recettes/dish.jpg', 'Gigi Recettes', 'orange', '');
  fts.run(2, '/x/Nico Ipad/page.jpg', 'Nico Ipad', 'white', 'recette du flan coco');
});

const ids = (args: Parameters<typeof searchPhotos>[1]): number[] =>
  searchPhotos(db, { ...args, limit: 50 }).photos.map((p) => p.id).sort();

describe('searchPhotos text filters', () => {
  it('text matches the folder name as well as the picture', () => {
    expect(ids({ text: 'recette' })).toEqual([1, 2]);
  });

  it('inImage matches only what is printed in the picture', () => {
    // The whole point of OCR: a folder called "Recettes" is not a recipe.
    expect(ids({ inImage: 'recette' })).toEqual([2]);
  });

  it('requires every inImage term, so two words narrow rather than widen', () => {
    expect(ids({ inImage: 'flan coco' })).toEqual([2]);
    expect(ids({ inImage: 'flan tarte' })).toEqual([]);
  });

  it('composes with the other filters instead of replacing them', () => {
    expect(ids({ inImage: 'recette', album: 'Gigi Recettes' })).toEqual([]);
    expect(ids({ inImage: 'recette', album: 'Nico Ipad' })).toEqual([2]);
  });

  it('matches nothing when every character of the term was stripped', () => {
    // Not the whole library: a filter the caller asked for must narrow or come
    // back empty. Returning all 42 913 photos reads as "they all contain this".
    expect(ids({ inImage: '-*-' })).toEqual([]);
    expect(ids({ text: '"*^:()-' })).toEqual([]);
    // A blank string is not a filter at all, and stays inert.
    expect(ids({ inImage: '   ' })).toEqual([1, 2]);
  });

  it('does not match the dominant colour, which describes the photo not its text', () => {
    // Photo 1 is orange and holds no text; photo 2 is white and holds the words.
    // While colour shared the OCR column, inImage:"grey" returned 24 056 photos
    // against a text-bearing corpus of 7 785.
    expect(ids({ inImage: 'orange' })).toEqual([]);
    expect(ids({ inImage: 'white' })).toEqual([]);
    expect(ids({ text: 'orange' })).toEqual([1]);
  });

  it('does not match a title or description, which are not printed in the photo', () => {
    db.prepare("INSERT INTO photos(id, path, albumPath) VALUES (3, '/x/m27.png', 'astro')").run();
    db.prepare(
      'INSERT INTO photos_fts(rowid, path, groupName, albumPath, place, people, tags, caption, ocr) ' +
        "VALUES (3, '/x/m27.png', '', 'astro', '', '', '', ?, '')",
    ).run("M27 - Nébuleuse de l'haltère");
    expect(ids({ inImage: 'Nebuleuse' })).toEqual([]);
    expect(ids({ text: 'Nebuleuse' })).toEqual([3]);
  });

  it('survives a control character instead of throwing out of the tool handler', () => {
    // A NUL truncates the query at the C string boundary, mid-literal, and SQLite
    // raises "unterminated string" from a handler that does not catch it.
    expect(() => ids({ inImage: 'flan\u0000coco' })).not.toThrow();
    expect(() => ids({ text: 'a\u0000b' })).not.toThrow();
    expect(ids({ inImage: 'flan\u0000coco' })).toEqual([2]);
  });

  it('does not let an inImage term leak into the other columns', () => {
    // "Gigi" appears in photo 1's path and album, never in its caption.
    expect(ids({ inImage: 'Gigi' })).toEqual([]);
    expect(ids({ text: 'Gigi' })).toEqual([1]);
  });
});

describe('getPhoto, on a photograph dated from the logbook', () => {
  it('reports the proposal apart from the photo, with its evidence and error bound', () => {
    // Never merged into captureDate. A reader has to be able to tell an inferred
    // date from a camera's own reading without knowing how the index was built.
    db.prepare(
      `INSERT INTO photo_proposals(photoId, date, dateSource, latitude, longitude,
                                   positionSource, evidence, spanHours, confidence)
       VALUES (1, '1999-12-04', 'logbook-bracket', 14.25, -41.55,
               'logbook-interpolated', '["logbook/p024/003","logbook/p024/004"]', 12.5, 'proposed')`,
    ).run();

    const photo = getPhoto(db, 1);
    expect(photo?.['captureDate']).not.toBe('1999-12-04');
    expect(photo?.['proposal']).toEqual({
      date: '1999-12-04',
      dateSource: 'logbook-bracket',
      latitude: 14.25,
      longitude: -41.55,
      positionSource: 'logbook-interpolated',
      evidence: ['logbook/p024/003', 'logbook/p024/004'],
      spanHours: 12.5,
      confidence: 'proposed',
    });
  });

  it('offers no proposal field at all for a photo that carries its own date', () => {
    expect(getPhoto(db, 2)).not.toHaveProperty('proposal');
  });
});

describe('the photographs the dating pass could not date', () => {
  beforeEach(() => {
    db.prepare('INSERT INTO photo_doubts(photoId, albumPath, reason) VALUES (?, ?, ?)')
      .run(1, 'Gigi Recettes', 'album-not-in-logbook');
  });

  it('gives the reason on the photo, beside the proposal and never inside it', () => {
    // A doubt is an assertion about the pass, not about the photograph. Folding
    // it into the photo's own fields would make "this has no date" and "the
    // camera recorded none" the same sentence, and they are not.
    expect(getPhoto(db, 1)).toMatchObject({
      doubt: { albumPath: 'Gigi Recettes', reason: 'album-not-in-logbook' },
    });
  });

  it('says nothing at all for a photo that carries no doubt', () => {
    expect(getPhoto(db, 2)).not.toHaveProperty('doubt');
  });

  it('finds the photos held up by one named reason', () => {
    expect(ids({ doubt: 'album-not-in-logbook' })).toEqual([1]);
  });

  it('finds every photo in doubt, whatever the reason', () => {
    expect(ids({ doubt: 'any' })).toEqual([1]);
  });

  it('finds the photos with no doubt against them', () => {
    expect(ids({ doubt: 'none' })).toEqual([2]);
  });
});
