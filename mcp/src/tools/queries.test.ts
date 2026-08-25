import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { searchPhotos } from './queries.ts';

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
    CREATE TABLE photo_people(photoId INTEGER, personId INTEGER);
    CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT);
    CREATE VIRTUAL TABLE photos_fts USING fts5(
      path, groupName, albumPath, place, people, tags, caption,
      content='', tokenize='unicode61 remove_diacritics 2');
  `);
  db.prepare('INSERT INTO photos(id, path, albumPath) VALUES (1, ?, ?)')
    .run('/x/Gigi Recettes/dish.jpg', 'Gigi Recettes');
  db.prepare('INSERT INTO photos(id, path, albumPath) VALUES (2, ?, ?)')
    .run('/x/Nico Ipad/page.jpg', 'Nico Ipad');
  const fts = db.prepare(
    'INSERT INTO photos_fts(rowid, path, groupName, albumPath, place, people, tags, caption) ' +
      "VALUES (?, ?, '', ?, '', '', '', ?)",
  );
  fts.run(1, '/x/Gigi Recettes/dish.jpg', 'Gigi Recettes', 'orange');
  fts.run(2, '/x/Nico Ipad/page.jpg', 'Nico Ipad', 'white recette du flan coco');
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

  it('leaves the result unfiltered when the term is blank or pure punctuation', () => {
    expect(ids({ inImage: '   ' })).toEqual([1, 2]);
    expect(ids({ inImage: '-*-' })).toEqual([1, 2]);
  });

  it('does not let an inImage term leak into the other columns', () => {
    // "Gigi" appears in photo 1's path and album, never in its caption.
    expect(ids({ inImage: 'Gigi' })).toEqual([]);
    expect(ids({ text: 'Gigi' })).toEqual([1]);
  });
});
