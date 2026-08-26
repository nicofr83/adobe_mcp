import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadDoubts, loadProposals } from './dating.ts';

let dir: string;
let store: string;

const seed = (rows: { photoId: string; date: string; lat?: number; lon?: number }[]): void => {
  const db = new Database(store);
  db.exec(`CREATE TABLE proposals(
    photoId TEXT PRIMARY KEY, date TEXT, dateSource TEXT NOT NULL,
    latitude REAL, longitude REAL, positionSource TEXT, evidence TEXT NOT NULL,
    spanHours REAL, confidence TEXT NOT NULL, createdAt TEXT NOT NULL)`);
  const insert = db.prepare(
    `INSERT INTO proposals VALUES (@photoId, @date, 'logbook-bracket', @latitude, @longitude,
      'logbook-interpolated', '["l1","l2"]', 12.5, 'proposed', '2026-08-26')`,
  );
  for (const r of rows) {
    insert.run({ photoId: r.photoId, date: r.date, latitude: r.lat ?? null, longitude: r.lon ?? null });
  }
  db.close();
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dating-index-'));
  store = path.join(dir, 'dating.db');
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('loadProposals', () => {
  it('reads the proposals keyed by the id that survives a rebuild', () => {
    seed([{ photoId: 'asset-a', date: '1999-12-04', lat: 14.25, lon: -41.55 }]);
    const out = loadProposals(store);
    expect(out?.get('asset-a')).toMatchObject({
      date: '1999-12-04', latitude: 14.25, longitude: -41.55,
      confidence: 'proposed', spanHours: 12.5,
    });
  });

  it('keeps the evidence, so a proposal can always be traced to the logbook', () => {
    seed([{ photoId: 'asset-a', date: '1999-12-04' }]);
    expect(loadProposals(store)?.get('asset-a')?.evidence).toEqual(['l1', 'l2']);
  });

  it('treats a missing store as normal, the way a missing content store is', () => {
    // Dating is an optional pass over an optional corpus. A fresh clone has to
    // produce a working index before anyone has transcribed a logbook.
    expect(loadProposals(path.join(dir, 'nope.db'))).toBeNull();
  });

  it('opens the store read-only, so an index build can never write a proposal', () => {
    seed([{ photoId: 'asset-a', date: '1999-12-04' }]);
    loadProposals(store);
    const db = new Database(store, { readonly: true });
    expect(db.prepare('SELECT COUNT(*) n FROM proposals').get()).toEqual({ n: 1 });
    db.close();
  });
});

const seedDoubts = (rows: { photoId: string; albumPath: string; reason: string }[]): void => {
  const db = new Database(store);
  db.exec(`CREATE TABLE IF NOT EXISTS unresolved(
    photoId TEXT PRIMARY KEY, albumPath TEXT NOT NULL,
    reason TEXT NOT NULL, createdAt TEXT NOT NULL)`);
  const insert = db.prepare(
    `INSERT INTO unresolved VALUES (@photoId, @albumPath, @reason, '2026-08-26')`,
  );
  for (const r of rows) insert.run(r);
  db.close();
};

describe('loadDoubts', () => {
  it('reads why a photo has no proposal, keyed by the id that survives a rebuild', () => {
    seedDoubts([
      { photoId: 'asset-b', albumPath: '2002/2002-24 TCI', reason: 'album-not-in-logbook' },
    ]);
    expect(loadDoubts(store)?.get('asset-b')).toEqual({
      albumPath: '2002/2002-24 TCI', reason: 'album-not-in-logbook',
    });
  });

  it('is null when no dating store has been built yet', () => {
    // A fresh clone must produce a working index before anyone has transcribed
    // a logbook. Same contract as loadProposals.
    expect(loadDoubts(path.join(dir, 'absent.db'))).toBeNull();
  });

  it('is an empty map for a store written before the table existed', () => {
    // dating.db predates `unresolved` by several runs. An older store is not a
    // broken one, and a build must not fall over on it.
    seed([{ photoId: 'asset-a', date: '1999-12-04' }]);
    expect(loadDoubts(store)?.size).toBe(0);
  });
});
