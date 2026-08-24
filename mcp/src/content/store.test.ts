import { describe, expect, it } from 'vitest';
import { knownShas, openContentStore, putEmbedding, putOcr, putVisual } from './store.ts';

describe('content store', () => {
  it('round-trips every signal and reports what it already knows', () => {
    const db = openContentStore(':memory:');

    putOcr(db, { sha256: 'aa', text: 'crème fraîche', lang: 'fr-FR', blocks: 2 });
    putVisual(db, { sha256: 'aa', dhash: 0x0f0f0f0f0f0f0f0fn, r: 12, g: 34, b: 56, colorName: 'navy' });
    putEmbedding(db, { sha256: 'aa', model: 'jina-clip-v2', dim: 4, scale: 0.01, vec: Buffer.from([1, -2, 3, -4]) });

    expect(knownShas(db, 'ocr')).toEqual(new Set(['aa']));
    expect(knownShas(db, 'embeddings')).toEqual(new Set(['aa']));

    const row = db.prepare('SELECT text, lang FROM ocr WHERE sha256 = ?').get('aa');
    expect(row).toEqual({ text: 'crème fraîche', lang: 'fr-FR' });

    // dhash is a 64-bit value: it must survive as a bigint, not lose precision as a double.
    const visual = db.prepare('SELECT dhash FROM visual WHERE sha256 = ?').safeIntegers().get('aa');
    expect(visual).toEqual({ dhash: 0x0f0f0f0f0f0f0f0fn });
  });

  it('overwrites a signal recomputed with a new model', () => {
    const db = openContentStore(':memory:');
    putEmbedding(db, { sha256: 'bb', model: 'old', dim: 2, scale: 1, vec: Buffer.from([1, 2]) });
    putEmbedding(db, { sha256: 'bb', model: 'new', dim: 2, scale: 1, vec: Buffer.from([3, 4]) });

    const row = db.prepare('SELECT model FROM embeddings WHERE sha256 = ?').get('bb');
    expect(row).toEqual({ model: 'new' });
    expect(db.prepare('SELECT count(*) c FROM embeddings').get()).toEqual({ c: 1 });
  });

  it('round-trips a dhash above 2^63 without better-sqlite3 throwing', () => {
    const db = openContentStore(':memory:');
    const unsigned = 0xff00ff00ff00ff00n;

    putVisual(db, { sha256: 'cc', dhash: unsigned, r: 1, g: 2, b: 3, colorName: 'slate' });

    const visual = db.prepare('SELECT dhash FROM visual WHERE sha256 = ?').safeIntegers().get('cc') as {
      dhash: bigint;
    };
    // Stored as the signed reinterpretation of the bit pattern; consumers mask back to unsigned on read.
    expect(visual.dhash & 0xffffffffffffffffn).toBe(unsigned);
  });
});
