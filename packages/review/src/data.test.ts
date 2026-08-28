import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { albumPhotos, albumsInReview, candidatesFor, evidenceFor } from './data.ts';

/**
 * The stores are built in memory rather than read from disk: these tests are
 * about the shape the interface reads, and a test that needs the external
 * volume mounted is a test nobody runs.
 */
function stores(): {
  dating: Database.Database; index: Database.Database; documents: Database.Database;
} {
  const dating = new Database(':memory:');
  dating.exec(`
    CREATE TABLE proposals(photoId TEXT PRIMARY KEY, date TEXT, dateSource TEXT NOT NULL,
      latitude REAL, longitude REAL, positionSource TEXT, evidence TEXT NOT NULL,
      spanHours REAL, confidence TEXT NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE unresolved(photoId TEXT, albumPath TEXT, reason TEXT, candidates TEXT,
      createdAt TEXT);`);
  const index = new Database(':memory:');
  index.exec(`CREATE TABLE photos(cloudAssetId TEXT, path TEXT, albumPath TEXT,
    captureDate TEXT, dateSource TEXT);`);
  const documents = new Database(':memory:');
  documents.exec(`CREATE TABLE log_entries(id TEXT PRIMARY KEY, date TEXT, time TEXT,
    latitude REAL, longitude REAL, remark TEXT);`);
  return { dating, index, documents };
}

describe('albumsInReview', () => {
  let s: ReturnType<typeof stores>;
  beforeEach(() => { s = stores(); });
  afterEach(() => { s.dating.close(); s.index.close(); s.documents.close(); });

  it('groups doubts by album and names their reasons, commonest first', () => {
    s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)').run('a1', '2000/x', 'not-a-stay', null, 'now');
    s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)').run('a2', '2000/x', 'not-a-stay', null, 'now');
    s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)').run('a3', '2000/x', 'no-place-in-name', null, 'now');

    const [album] = albumsInReview(s);
    expect(album?.albumPath).toBe('2000/x');
    expect(album?.doubts).toBe(3);
    expect(album?.reasons.map((r) => r.reason)).toEqual(['not-a-stay', 'no-place-in-name']);
  });

  it('counts an album that has only proposals, which carry no album of their own', () => {
    // A proposal is keyed by photo. Without the join through the index an album
    // whose photographs were all dated would vanish from the list entirely.
    s.index.prepare('INSERT INTO photos VALUES (?,?,?,?,?)')
      .run('p1', '/x/1.jpg', '2000/dated', null, null);
    s.dating.prepare('INSERT INTO proposals VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('p1', '2000-08-05', 'logbook-bracket', 14, -61, 'logbook-interpolated', '["l1"]', 96, 'proposed', 'now');

    const found = albumsInReview(s).find((a) => a.albumPath === '2000/dated');
    expect(found?.proposals).toBe(1);
    expect(found?.doubts).toBe(0);
  });
});

describe('albumPhotos', () => {
  let s: ReturnType<typeof stores>;
  beforeEach(() => { s = stores(); });
  afterEach(() => { s.dating.close(); s.index.close(); s.documents.close(); });

  it('keeps the reading and the inference in separate fields', () => {
    // The whole point. A photograph may carry an EXIF date AND a proposal, and
    // merging them into one date is the one thing this interface may not do.
    s.index.prepare('INSERT INTO photos VALUES (?,?,?,?,?)')
      .run('p1', '/x/1.jpg', '2000/x', '2000-08-05T10:00:00', 'exif');
    s.dating.prepare('INSERT INTO proposals VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('p1', '2000-07-30', 'logbook-bracket', 14, -61, 'logbook-interpolated', '["l1","l2"]', 96, 'proposed', 'now');

    const [photo] = albumPhotos(s, '2000/x');
    expect(photo?.captureDate).toBe('2000-08-05T10:00:00');
    expect(photo?.dateSource).toBe('exif');
    expect(photo?.proposal?.date).toBe('2000-07-30');
    expect(photo?.proposal?.confidence).toBe('proposed');
  });

  it('reads the evidence back as a list, not as the JSON it is stored in', () => {
    s.index.prepare('INSERT INTO photos VALUES (?,?,?,?,?)').run('p1', '/x/1.jpg', '2000/x', null, null);
    s.dating.prepare('INSERT INTO proposals VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('p1', '2000-07-30', 'logbook-bracket', null, null, null, '["l1","l2"]', 96, 'proposed', 'now');
    expect(albumPhotos(s, '2000/x')[0]?.proposal?.evidence).toEqual(['l1', 'l2']);
  });

  it('carries a doubt through with its reason', () => {
    s.index.prepare('INSERT INTO photos VALUES (?,?,?,?,?)').run('p1', '/x/1.jpg', '2000/x', null, null);
    s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)').run('p1', '2000/x', 'not-a-stay', null, 'now');
    const [photo] = albumPhotos(s, '2000/x');
    expect(photo?.doubt).toBe('not-a-stay');
    expect(photo?.proposal).toBeNull();
  });

  it('returns nothing for an album with no photographs rather than throwing', () => {
    // An empty IN () is not valid SQL, and an album can be empty.
    expect(albumPhotos(s, 'nope')).toEqual([]);
  });
});

describe('evidenceFor', () => {
  it('returns the log entries in the order the book wrote them', () => {
    const s = stores();
    try {
      const insert = s.documents.prepare('INSERT INTO log_entries VALUES (?,?,?,?,?,?)');
      insert.run('l2', '1999-12-06', '16:59', 15.4, -48.4, 'later');
      insert.run('l1', '1999-12-04', '00:00', 14.4, -41.9, 'earlier');
      expect(evidenceFor(s, ['l1', 'l2']).map((e) => e.id)).toEqual(['l1', 'l2']);
      expect(evidenceFor(s, [])).toEqual([]);
    } finally {
      s.dating.close(); s.index.close(); s.documents.close();
    }
  });
});

describe('candidatesFor', () => {
  it('offers the stays an ambiguous album could be, so the choice is one click', () => {
    // `several-visits` is not a failure, it is a question. A question that
    // arrives without its options makes the reader go and find them, which is
    // exactly the work the pass was supposed to have done.
    const s = stores();
    try {
      const stays = [
        { place: 'Venezuela', from: '2001-04-03', to: '2001-04-04', fixes: 5 },
        { place: 'Venezuela', from: '2001-05-31', to: '2001-10-19', fixes: 57 },
      ];
      s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)')
        .run('p1', '2000-2001/2001-06 Venezuela', 'several-visits', JSON.stringify(stays), 'now');

      expect(candidatesFor(s, '2000-2001/2001-06 Venezuela')).toEqual(stays);
    } finally {
      s.dating.close(); s.index.close(); s.documents.close();
    }
  });

  it('offers nothing for an album whose doubt has no options', () => {
    const s = stores();
    try {
      s.dating.prepare('INSERT INTO unresolved VALUES (?,?,?,?,?)')
        .run('p1', '2000/x', 'not-a-stay', null, 'now');
      expect(candidatesFor(s, '2000/x')).toEqual([]);
    } finally {
      s.dating.close(); s.index.close(); s.documents.close();
    }
  });
});
