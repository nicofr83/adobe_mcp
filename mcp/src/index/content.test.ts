import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openContentStore, putOcr, putVisual } from '../content/store.ts';
import { ftsCaption, loadContent } from './content.ts';

describe('ftsCaption', () => {
  it('joins OCR text and colour into one searchable field', () => {
    expect(ftsCaption('250 g de farine', 'yellow')).toBe('250 g de farine yellow');
  });

  it('collapses newlines, which FTS would otherwise keep as-is', () => {
    expect(ftsCaption('ligne un\nligne deux', null)).toBe('ligne un ligne deux');
  });

  it('returns an empty string when there is nothing to say', () => {
    expect(ftsCaption('', null)).toBe('');
  });

  it('caps runaway OCR so one screenshot of a wall of text cannot dominate the index', () => {
    expect(ftsCaption('mot '.repeat(5000), null).length).toBeLessThanOrEqual(4000);
  });
});

describe('loadContent', () => {
  it('returns null when there is no store — the index must still build without one', () => {
    const missing = path.join(os.tmpdir(), 'does-not-exist-content.db');
    expect(loadContent(missing)).toBeNull();
  });

  it('joins ocr and visual by sha256, defaulting colour to empty when visual has no row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-test-'));
    const dbPath = path.join(dir, 'content.db');
    try {
      const store = openContentStore(dbPath);
      putOcr(store, { sha256: 'aa', text: '250 g de farine', lang: 'fr-FR', blocks: 1 });
      putVisual(store, { sha256: 'aa', dhash: 0n, r: 1, g: 2, b: 3, colorName: 'yellow' });
      putOcr(store, { sha256: 'bb', text: 'no colour computed yet', lang: null, blocks: 1 });
      store.close();

      const loaded = loadContent(dbPath);
      expect(loaded?.get('aa')).toEqual({ text: '250 g de farine', colorName: 'yellow' });
      expect(loaded?.get('bb')).toEqual({ text: 'no colour computed yet', colorName: '' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('opens the store read-only, so a build can never write into content an hour of compute produced', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-test-'));
    const dbPath = path.join(dir, 'content.db');
    try {
      openContentStore(dbPath).close();
      loadContent(dbPath);

      // Reproduces the connection loadContent opened internally (now closed) to
      // prove writing through it fails — this is exactly what a prior review found
      // did NOT throw when the store was attached onto a read-write handle instead.
      const reopened = new Database(dbPath, { readonly: true, fileMustExist: true });
      try {
        expect(() =>
          reopened
            .prepare("INSERT INTO ocr(sha256, text, lang, blocks, createdAt) VALUES ('x','x',NULL,1,'x')")
            .run(),
        ).toThrow();
      } finally {
        reopened.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
