import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { refreshProseSpans } from './spans.ts';
import { openDocumentStore, putDocument, putPage, putPassage } from './store.ts';

let dir: string;
let db: ReturnType<typeof openDocumentStore>;

const page = (ordinal: number, dates: readonly (string | null)[], documentId = 'ma-vie'): void => {
  const id = `${documentId}/p${String(ordinal).padStart(3, '0')}`;
  putPage(db, {
    id, documentId, ordinal, imagePath: `${id}.jpg`, width: 800, height: 1200, rotation: 0,
  });
  dates.forEach((dateFrom, i) => {
    putPassage(db, {
      id: `${id}/${i}`, documentId, pageId: id, ordinal: i,
      text: 'x', dateFrom, dateTo: null, confidence: 'transcribed',
    });
  });
};

const spans = (documentId = 'ma-vie'): Record<string, unknown>[] =>
  db.prepare(
    `SELECT ordinal, startAt, endAt, spanSource FROM pages
      WHERE documentId = ? ORDER BY ordinal`,
  ).all(documentId) as Record<string, unknown>[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spans-test-'));
  db = openDocumentStore(path.join(dir, 'documents.db'));
  for (const id of ['ma-vie', 'logbook']) {
    putDocument(db, {
      id, kind: 'handwritten', title: id, author: null,
      sourcePath: `${id}.pdf`, pageCount: 1, sha256: id,
    });
  }
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('refreshProseSpans', () => {
  it('spans the first page from the first to the last date written on it', () => {
    page(1, ['1999-08-05', '1999-08-04', '1999-08-07']);
    refreshProseSpans(db, 'ma-vie');
    expect(spans()).toEqual([
      { ordinal: 1, startAt: '1999-08-04', endAt: '1999-08-07', spanSource: 'passages' },
    ]);
  });

  it('starts every later page where the page before it ended', () => {
    // The narrative does not restart at the sheet. Whatever page 2 is about
    // happened between the last day page 1 named and the last day page 2 names,
    // and its own first date is only the first day it happens to mention.
    page(1, ['1999-08-04', '1999-08-07']);
    page(2, ['1999-08-15', '1999-08-11']);
    refreshProseSpans(db, 'ma-vie');
    expect(spans()[1]).toEqual({
      ordinal: 2, startAt: '1999-08-07', endAt: '1999-08-15', spanSource: 'passages',
    });
  });

  it('carries the day across a page that writes none', () => {
    // 22 of the 103 pages of `Ma vie` name no day at all. The narrative does not
    // stop at the sheet: the page continues the day the one before it ended on.
    page(1, ['1999-08-04', '1999-08-07']);
    page(2, [null]);
    page(3, ['1999-08-11']);
    expect(refreshProseSpans(db, 'ma-vie')).toEqual({ dated: 2, carried: 1 });
    expect(spans()).toEqual([
      { ordinal: 1, startAt: '1999-08-04', endAt: '1999-08-07', spanSource: 'passages' },
      { ordinal: 2, startAt: '1999-08-07', endAt: '1999-08-07', spanSource: 'carried' },
      { ordinal: 3, startAt: '1999-08-07', endAt: '1999-08-11', spanSource: 'passages' },
    ]);
  });

  it('carries across a run of pages that write none', () => {
    page(1, ['1999-08-04']);
    page(2, [null]);
    page(3, []);
    page(4, ['1999-08-20']);
    expect(spans().length).toBe(4);
    refreshProseSpans(db, 'ma-vie');
    expect(spans().map((r) => [r['ordinal'], r['startAt'], r['endAt'], r['spanSource']])).toEqual([
      [1, '1999-08-04', '1999-08-04', 'passages'],
      [2, '1999-08-04', '1999-08-04', 'carried'],
      [3, '1999-08-04', '1999-08-04', 'carried'],
      [4, '1999-08-04', '1999-08-20', 'passages'],
    ]);
  });

  it('leaves a page with nothing before it undated rather than inventing a day', () => {
    page(1, [null]);
    page(2, ['1999-08-04', '1999-08-06']);
    refreshProseSpans(db, 'ma-vie');
    expect(spans()).toEqual([
      { ordinal: 1, startAt: null, endAt: null, spanSource: null },
      // Nothing to start from, so page 2 falls back to its own first day.
      { ordinal: 2, startAt: '1999-08-04', endAt: '1999-08-06', spanSource: 'passages' },
    ]);
  });

  it('touches only the document it was asked about', () => {
    // The logbook fills its spans from log_entries, page by page, as it is
    // transcribed. A pass over passages must not reach in and overwrite them.
    page(1, ['1999-08-04'], 'logbook');
    page(1, ['1999-09-01']);
    refreshProseSpans(db, 'ma-vie');
    expect(spans('logbook')[0]).toEqual({
      ordinal: 1, startAt: null, endAt: null, spanSource: null,
    });
  });
});
