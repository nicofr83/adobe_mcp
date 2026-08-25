import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage, putPassage } from './store.ts';

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documents-test-'));
  dbPath = path.join(dir, 'documents.db');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const doc = {
  id: 'logbook', kind: 'handwritten' as const, title: 'Journal du bord',
  author: 'Nicolas CUVILLIER', sourcePath: 'docs/journal de bord/x.pdf',
  pageCount: 24, sha256: 'abc',
};

describe('the documents store', () => {
  it('round-trips a document, a page and a passage', () => {
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putPage(db, {
      id: 'logbook/p007', documentId: 'logbook', ordinal: 7,
      imagePath: 'docs/pages/journal-de-bord/p007.jpg',
      width: 792, height: 1304, rotation: 0,
    });
    putPassage(db, {
      id: 'logbook/p007/1', documentId: 'logbook', pageId: 'logbook/p007',
      ordinal: 1, text: 'Noël passé en Algarve.', confidence: 'transcribed',
    });
    const row = db.prepare('SELECT text, pageId FROM passages WHERE id = ?').get('logbook/p007/1');
    expect(row).toEqual({ text: 'Noël passé en Algarve.', pageId: 'logbook/p007' });
    db.close();
  });

  it('re-running an ingest updates rather than duplicating', () => {
    // The whole pipeline is rebuildable, so every writer must be idempotent:
    // a second run must leave one row, not two.
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putDocument(db, { ...doc, title: 'Journal de bord' });
    const rows = db.prepare('SELECT title FROM documents').all();
    expect(rows).toEqual([{ title: 'Journal de bord' }]);
    db.close();
  });

  it('keeps a page span null until log entries fill it', () => {
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putPage(db, {
      id: 'logbook/p001', documentId: 'logbook', ordinal: 1,
      imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
    });
    const row = db.prepare('SELECT startAt, startLat FROM pages WHERE id = ?').get('logbook/p001');
    expect(row).toEqual({ startAt: null, startLat: null });
    db.close();
  });
});
