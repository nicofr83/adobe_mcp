import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument } from './store.ts';
import { ingestPages, readPageManifest } from './pdf.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const MANIFEST = {
  document: 'journal-de-bord',
  source: 'FunFun-j de bord.pdf',
  pages: [
    { page: 1, file: 'journal-de-bord/p001.jpg', width: 830, height: 1300, rotation: 0, boxWidthPt: 156, boxHeightPt: 241 },
    { page: 2, file: 'journal-de-bord/p002.jpg', width: 774, height: 1267, rotation: 0, boxWidthPt: 612, boxHeightPt: 1008 },
  ],
};

describe('page ingestion', () => {
  it('reads a manifest written by pdfpages', () => {
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const m = readPageManifest(p);
    expect(m.document).toBe('journal-de-bord');
    expect(m.pages).toHaveLength(2);
    expect(m.pages[0]).toMatchObject({ page: 1, width: 830, height: 1300 });
  });

  it('writes one pages row per manifest entry, with a stable id', () => {
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const db = openDocumentStore(path.join(dir, 'documents.db'));
    putDocument(db, {
      id: 'logbook', kind: 'handwritten', title: 'Journal du bord', author: null,
      sourcePath: 'x.pdf', pageCount: 2, sha256: 'abc',
    });
    expect(ingestPages(db, 'logbook', p)).toBe(2);
    const rows = db.prepare('SELECT id, ordinal, imagePath, width FROM pages ORDER BY ordinal').all();
    expect(rows).toEqual([
      { id: 'logbook/p001', ordinal: 1, imagePath: 'journal-de-bord/p001.jpg', width: 830 },
      { id: 'logbook/p002', ordinal: 2, imagePath: 'journal-de-bord/p002.jpg', width: 774 },
    ]);
    db.close();
  });

  it('re-ingesting preserves a span that a later pass filled', () => {
    // Re-running extraction must not undo the logbook parse. This is the
    // property putPage's excluded columns exist for; assert it end to end.
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const db = openDocumentStore(path.join(dir, 'documents.db'));
    putDocument(db, {
      id: 'logbook', kind: 'handwritten', title: 'x', author: null,
      sourcePath: 'x.pdf', pageCount: 2, sha256: 'abc',
    });
    ingestPages(db, 'logbook', p);
    db.prepare("UPDATE pages SET startAt = '1999-12-04T00:00:00Z' WHERE id = 'logbook/p001'").run();
    ingestPages(db, 'logbook', p);
    const row = db.prepare("SELECT startAt FROM pages WHERE id = 'logbook/p001'").get();
    expect(row).toEqual({ startAt: '1999-12-04T00:00:00Z' });
    db.close();
  });
});
