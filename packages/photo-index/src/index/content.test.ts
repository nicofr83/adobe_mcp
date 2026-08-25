import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openContentStore, putOcr, putVisual, openContentReader } from '../content/store.ts';
import { ftsOcr, loadContent } from './content.ts';

describe('ftsOcr', () => {
  it('returns the OCR text alone — the colour is indexed under caption instead', () => {
    // While colour shared this column, `inImage: "grey"` matched 24 056 photos
    // against a text-bearing corpus of 7 785.
    expect(ftsOcr('250 g de farine')).toBe('250 g de farine');
  });

  it('collapses newlines, which FTS would otherwise keep as-is', () => {
    expect(ftsOcr('ligne un\nligne deux')).toBe('ligne un ligne deux');
  });

  it('returns an empty string when there is nothing to say', () => {
    expect(ftsOcr('')).toBe('');
  });

  it('caps runaway OCR so one screenshot of a wall of text cannot dominate the index', () => {
    expect(ftsOcr('mot '.repeat(5000)).length).toBeLessThanOrEqual(4000);
  });

  it('never carries a colour word, whatever the text length', () => {
    // The cap used to decide whether the colour survived; now it cannot appear
    // here at all, so the 24 photos with 4000+ characters are no longer a case.
    expect(ftsOcr('mot '.repeat(5000))).not.toContain('green');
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

      // Assert on THE connection loadContent uses, not on a second one opened
      // here: a previous version of this test opened its own read-only handle and
      // checked that IT rejected writes, which stayed true no matter what
      // loadContent did — it passed unchanged against a loadContent that opened
      // the store read-write and inserted a row.
      const db = openContentReader(dbPath);
      try {
        expect(db.readonly).toBe(true);
        expect(() =>
          db
            .prepare("INSERT INTO ocr(sha256, text, lang, blocks, createdAt) VALUES ('x','x',NULL,1,'x')")
            .run(),
        ).toThrow();
      } finally {
        db.close();
      }
      // And loadContent leaves nothing behind: it must not have written either.
      loadContent(dbPath);
      const audit = new Database(dbPath, { readonly: true, fileMustExist: true });
      try {
        const { n } = audit.prepare('SELECT COUNT(*) AS n FROM ocr').get() as { n: number };
        expect(n).toBe(0);
      } finally {
        audit.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
