import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DATING_SCHEMA } from './schema.ts';
import { migrate, writeVerdicts } from './store.ts';
import type { Proposal } from './propose.ts';
import type { Unresolved } from './unresolved.ts';

const proposal = (photoId: string, date: string): Proposal => ({
  photoId, date, dateSource: 'logbook-bracket', latitude: null, longitude: null,
  positionSource: null, evidence: [], spanHours: null, confidence: 'proposed',
});

const doubt = (photoId: string, albumPath: string): Unresolved =>
  ({ photoId, albumPath, reason: 'not-a-stay', candidates: null });

describe('migrate', () => {
  it('adds a column a database written before it existed has never seen', () => {
    // The store on disk was created by an earlier pass. `CREATE TABLE IF NOT
    // EXISTS` leaves it exactly as it was, so the first write of the new column
    // fails with "no such column" — on the user's machine, not here.
    const old = new Database(':memory:');
    old.exec(`CREATE TABLE unresolved(photoId TEXT PRIMARY KEY, albumPath TEXT NOT NULL,
      reason TEXT NOT NULL, createdAt TEXT NOT NULL);`);
    try {
      migrate(old);
      const columns = (old.prepare("SELECT name FROM pragma_table_info('unresolved')")
        .all() as { name: string }[]).map((c) => c.name);
      expect(columns).toContain('candidates');
      expect(() => migrate(old)).not.toThrow();
    } finally {
      old.close();
    }
  });
});

describe('writeVerdicts', () => {
  let store: Database.Database;
  beforeEach(() => { store = new Database(':memory:'); store.exec(DATING_SCHEMA); });
  afterEach(() => { store.close(); });

  const rows = (table: string): string[] =>
    (store.prepare(`SELECT photoId FROM ${table} ORDER BY photoId`).all() as { photoId: string }[])
      .map((r) => r.photoId);

  it('leaves no row for a photograph the pass no longer visits', () => {
    // The whole point. The hierarchy was reorganised, an album gained a month
    // in its name and its photographs are dated outright — the pass never walks
    // them again. Updating in place keeps last month's doubt standing, pointing
    // at an album that no longer exists.
    writeVerdicts(store, [], [doubt('gone', '2002/2002-24 TCI')], 'then');
    writeVerdicts(store, [], [doubt('here', '2002/2002-05-BVI - Turk and Caicos')], 'now');

    expect(rows('unresolved')).toEqual(['here']);
  });

  it('drops a proposal the pass no longer makes', () => {
    writeVerdicts(store, [proposal('gone', '2000-07-02')], [], 'then');
    writeVerdicts(store, [proposal('here', '2000-07-22')], [], 'now');

    expect(rows('proposals')).toEqual(['here']);
  });

  it('writes a photograph into one table, never both', () => {
    writeVerdicts(store, [proposal('p1', '2002-03-14')], [doubt('p2', 'x')], 'now');

    expect(rows('proposals')).toEqual(['p1']);
    expect(rows('unresolved')).toEqual(['p2']);
  });

  it('stores the evidence as JSON the reader can parse back', () => {
    const cited = { ...proposal('p1', '2002-03-14'), evidence: ['l1', 'l2'] };
    writeVerdicts(store, [cited], [], 'now');

    const row = store.prepare('SELECT evidence FROM proposals').get() as { evidence: string };
    expect(JSON.parse(row.evidence)).toEqual(['l1', 'l2']);
  });

  it('keeps the candidate stays a doubt was raised with', () => {
    // Without them the interface can only say "this album is ambiguous", and
    // the person it is asking has to go and find the two stays themselves —
    // which is the whole of the work the pass was supposed to have done.
    const several: Unresolved = {
      photoId: 'p1', albumPath: '2000-2001/2000-07 Ste Lucie', reason: 'several-visits',
      candidates: [
        { place: 'Sainte-Lucie', from: '2000-07-11', to: '2000-07-17', fixes: 5 },
        { place: 'Sainte-Lucie', from: '2000-08-16', to: '2000-08-16', fixes: 3 },
      ],
    };
    writeVerdicts(store, [], [several], 'now');

    const row = store.prepare('SELECT candidates FROM unresolved').get() as { candidates: string };
    expect(JSON.parse(row.candidates)).toEqual(several.candidates);
  });

  it('leaves the candidates null for a doubt that has no options to offer', () => {
    writeVerdicts(store, [], [doubt('p1', 'x')], 'now');
    const row = store.prepare('SELECT candidates FROM unresolved').get() as { candidates: unknown };
    expect(row.candidates).toBeNull();
  });

  it('stamps every row with the time of the run that wrote it', () => {
    // createdAt used to be set on insert and left alone on update, so a row
    // rewritten by today's pass still claimed a date from two passes ago and
    // could not be told apart from a ghost.
    writeVerdicts(store, [proposal('p1', '2000-01-01')], [doubt('p2', 'x')], 'then');
    writeVerdicts(store, [proposal('p1', '2000-01-01')], [doubt('p2', 'x')], 'now');

    const seen = [
      ...(store.prepare('SELECT createdAt FROM proposals').all() as { createdAt: string }[]),
      ...(store.prepare('SELECT createdAt FROM unresolved').all() as { createdAt: string }[]),
    ].map((r) => r.createdAt);
    expect(seen).toEqual(['now', 'now']);
  });
});
