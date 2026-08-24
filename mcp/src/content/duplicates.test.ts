import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openContentStore, putVisual } from './store.ts';
import { findDuplicates, hamming } from './duplicates.ts';

describe('hamming', () => {
  it('is zero for identical hashes', () => {
    expect(hamming(0xff00ff00ff00ff00n, 0xff00ff00ff00ff00n)).toBe(0);
  });

  it('counts differing bits', () => {
    expect(hamming(0b1011n, 0b1000n)).toBe(2);
  });

  it('counts a full 64-bit inversion', () => {
    expect(hamming(0n, 0xffffffffffffffffn)).toBe(64);
  });

  it('handles the sign bit, which SQLite stores as a negative integer', () => {
    expect(hamming(-1n & 0xffffffffffffffffn, 0xffffffffffffffffn)).toBe(0);
  });
});

function makeIndexDb(photos: { id: number; path: string; sha256: string | null }[]): Database.Database {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE photos (id INTEGER PRIMARY KEY, path TEXT NOT NULL, sha256 TEXT)');
  const insert = db.prepare('INSERT INTO photos (id, path, sha256) VALUES (?, ?, ?)');
  for (const p of photos) insert.run(p.id, p.path, p.sha256);
  return db;
}

describe('findDuplicates', () => {
  it('returns nothing when there is no content store — a fresh clone has none', () => {
    const db = makeIndexDb([{ id: 1, path: 'a.jpg', sha256: 'aa' }]);
    try {
      const missing = path.join(os.tmpdir(), 'does-not-exist-content.db');
      expect(findDuplicates(db, missing, 5, 50)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('excludes photos with no sha256 and photos whose sha256 has no content row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicates-test-'));
    const contentPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(contentPath);
      putVisual(store, { sha256: 'aa', dhash: 0n, r: 0, g: 0, b: 0, colorName: '' });
      putVisual(store, { sha256: 'bb', dhash: 0n, r: 0, g: 0, b: 0, colorName: '' });
      store.close();

      const db = makeIndexDb([
        { id: 1, path: 'a.jpg', sha256: 'aa' },
        { id: 2, path: 'b.jpg', sha256: 'bb' },
        { id: 3, path: 'no-hash-yet.jpg', sha256: 'cc' }, // sha256 has no visual row
        { id: 4, path: 'no-sha.jpg', sha256: null }, // never hashed at all
      ]);
      try {
        const groups = findDuplicates(db, contentPath, 0, 50);
        expect(groups).toEqual([
          { distance: 0, photos: [{ id: 1, path: 'a.jpg' }, { id: 2, path: 'b.jpg' }] },
        ]);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('finds a near-duplicate within maxDistance and excludes a photo far outside it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicates-test-'));
    const contentPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(contentPath);
      putVisual(store, { sha256: 'aa', dhash: 0b1010n, r: 0, g: 0, b: 0, colorName: '' });
      putVisual(store, { sha256: 'bb', dhash: 0b1011n, r: 0, g: 0, b: 0, colorName: '' }); // 1 bit off aa
      putVisual(store, { sha256: 'cc', dhash: 0xffffffffffffffffn, r: 0, g: 0, b: 0, colorName: '' }); // far off
      store.close();

      const db = makeIndexDb([
        { id: 1, path: 'burst1.jpg', sha256: 'aa' },
        { id: 2, path: 'burst2.jpg', sha256: 'bb' },
        { id: 3, path: 'unrelated.jpg', sha256: 'cc' },
      ]);
      try {
        const groups = findDuplicates(db, contentPath, 1, 50);
        expect(groups).toEqual([
          { distance: 1, photos: [{ id: 1, path: 'burst1.jpg' }, { id: 2, path: 'burst2.jpg' }] },
        ]);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sorts nearest first and stops at limit', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicates-test-'));
    const contentPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(contentPath);
      // Four identical hashes: C(4,2) = 6 pairs, all at distance 0.
      for (const sha of ['a', 'b', 'c', 'd']) {
        putVisual(store, { sha256: sha, dhash: 0n, r: 0, g: 0, b: 0, colorName: '' });
      }
      // A fifth hash one bit off every other one, so its pairs sort after the zeros.
      putVisual(store, { sha256: 'e', dhash: 1n, r: 0, g: 0, b: 0, colorName: '' });
      store.close();

      const db = makeIndexDb(
        ['a', 'b', 'c', 'd', 'e'].map((sha, i) => ({ id: i + 1, path: `${sha}.jpg`, sha256: sha })),
      );
      try {
        const groups = findDuplicates(db, contentPath, 10, 3);
        expect(groups).toHaveLength(3);
        expect(groups.every((g) => g.distance === 0)).toBe(true);
        for (let i = 1; i < groups.length; i += 1) {
          expect(groups[i]!.distance).toBeGreaterThanOrEqual(groups[i - 1]!.distance);
        }
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns the closest pair even when many farther pairs precede it in row order', () => {
    // Reproduces R21: an anchor row has 20 neighbours at distance 3 — more than
    // `limit` — placed *before*, in row order, a genuine distance-0 exact-duplicate
    // pair. A scan that stops as soon as it has collected `limit` pairs never
    // reaches the duplicate at all; the correct answer puts it first.
    const anchor = 0n;
    // 20 disjoint 3-bit triples across bits 0-59: each is distance 3 from the
    // anchor (3 bits set) and distance 6 from every other leaf (6 disjoint bits
    // differ), so no leaf-leaf pair qualifies at maxDistance 3.
    const leaves: bigint[] = [];
    for (let k = 0; k < 20; k += 1) {
      const base = BigInt(k * 3);
      leaves.push((1n << base) | (1n << (base + 1n)) | (1n << (base + 2n)));
    }
    // 4 bits set, all above the leaves' range: distance 4 from the anchor and
    // distance 7 from every leaf — both over maxDistance 3, so this pair only
    // ever matches itself, at distance 0.
    const duplicateHash = (1n << 60n) | (1n << 61n) | (1n << 62n) | (1n << 63n);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicates-test-'));
    const contentPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(contentPath);
      putVisual(store, { sha256: 'anchor', dhash: anchor, r: 0, g: 0, b: 0, colorName: '' });
      leaves.forEach((dhash, i) => {
        putVisual(store, { sha256: `leaf${i}`, dhash, r: 0, g: 0, b: 0, colorName: '' });
      });
      putVisual(store, { sha256: 'dup1', dhash: duplicateHash, r: 0, g: 0, b: 0, colorName: '' });
      putVisual(store, { sha256: 'dup2', dhash: duplicateHash, r: 0, g: 0, b: 0, colorName: '' });
      store.close();

      // Row order matches insertion order above: anchor, 20 leaves, then the
      // duplicate pair last — so the duplicate pair is the very last one the
      // nested scan would reach.
      const photos = [
        { id: 1, path: 'anchor.jpg', sha256: 'anchor' },
        ...leaves.map((_, i) => ({ id: i + 2, path: `leaf${i}.jpg`, sha256: `leaf${i}` })),
        { id: 22, path: 'dup1.jpg', sha256: 'dup1' },
        { id: 23, path: 'dup2.jpg', sha256: 'dup2' },
      ];
      const db = makeIndexDb(photos);
      try {
        const groups = findDuplicates(db, contentPath, 3, 10);
        expect(groups).toHaveLength(10);
        expect(groups[0]).toEqual({
          distance: 0,
          photos: [{ id: 22, path: 'dup1.jpg' }, { id: 23, path: 'dup2.jpg' }],
        });
        expect(groups.slice(1).every((g) => g.distance === 3)).toBe(true);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('agrees with hamming() on every pair, across the 32/64-bit split and the sign bit', () => {
    // The fast path splits each hash into two 32-bit halves and popcounts those
    // separately; these values exercise that split (all-zero, all-ones, the sign
    // bit alone, low half only, high half only) against the readable hamming().
    const hashes: [string, bigint][] = [
      ['zero', 0n],
      ['allOnes', 0xffffffffffffffffn],
      ['signBit', 0x8000000000000000n],
      ['lowHalf', 0x00000000ffffffffn],
      ['highHalf', 0xffffffff00000000n],
    ];

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicates-test-'));
    const contentPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(contentPath);
      for (const [name, dhash] of hashes) {
        putVisual(store, { sha256: name, dhash, r: 0, g: 0, b: 0, colorName: '' });
      }
      store.close();

      const db = makeIndexDb(hashes.map(([name], i) => ({ id: i + 1, path: `${name}.jpg`, sha256: name })));
      try {
        // maxDistance 64 spans the whole range, so every pair comes back.
        const groups = findDuplicates(db, contentPath, 64, 100);
        const byName = new Map(hashes);
        const expectedPairs = (hashes.length * (hashes.length - 1)) / 2;
        expect(groups).toHaveLength(expectedPairs);
        for (const group of groups) {
          const [a, b] = group.photos;
          const nameA = a!.path.replace('.jpg', '');
          const nameB = b!.path.replace('.jpg', '');
          expect(group.distance).toBe(hamming(byName.get(nameA)!, byName.get(nameB)!));
        }
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
