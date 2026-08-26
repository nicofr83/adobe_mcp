import Database from 'better-sqlite3';
import { DOCUMENTS_SCHEMA } from './schema.ts';

export interface DocumentRow {
  readonly id: string;
  readonly kind: 'handwritten' | 'typed' | 'html';
  readonly title: string;
  readonly author: string | null;
  readonly sourcePath: string;
  readonly pageCount: number | null;
  readonly sha256: string;
}

export interface PageRow {
  readonly id: string;
  readonly documentId: string;
  readonly ordinal: number;
  readonly imagePath: string;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly label?: string | null;
  readonly region?: string | null;
}

export interface PassageRow {
  readonly id: string;
  readonly documentId: string;
  readonly pageId: string | null;
  readonly ordinal: number;
  readonly text: string;
  readonly dateFrom?: string | null;
  readonly dateTo?: string | null;
  readonly confidence: 'transcribed' | 'reviewed' | 'uncertain';
}

export function openDocumentStore(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(DOCUMENTS_SCHEMA);
  // `CREATE TABLE IF NOT EXISTS` does nothing to a table that is already there,
  // so a column added after the first store was written has to be added by hand.
  const columns = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'spanSource')) {
    db.exec('ALTER TABLE pages ADD COLUMN spanSource TEXT');
  }
  return db;
}

/** Read-only handle, for anything that must not be able to write. */
export function openDocumentReader(path: string): Database.Database {
  return new Database(path, { readonly: true, fileMustExist: true });
}

export function putDocument(db: Database.Database, row: DocumentRow): void {
  db.prepare(
    `INSERT INTO documents(id, kind, title, author, sourcePath, pageCount, sha256)
     VALUES (@id, @kind, @title, @author, @sourcePath, @pageCount, @sha256)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind, title = excluded.title, author = excluded.author,
       sourcePath = excluded.sourcePath, pageCount = excluded.pageCount,
       sha256 = excluded.sha256`,
  ).run({ ...row, author: row.author ?? null, pageCount: row.pageCount ?? null });
}

export function putPage(db: Database.Database, row: PageRow): void {
  // The span columns are deliberately absent from the update list: they are
  // derived from log_entries by a later pass, and re-ingesting the images must
  // not wipe them.
  db.prepare(
    `INSERT INTO pages(id, documentId, ordinal, label, imagePath, region, rotation, width, height)
     VALUES (@id, @documentId, @ordinal, @label, @imagePath, @region, @rotation, @width, @height)
     ON CONFLICT(id) DO UPDATE SET
       ordinal = excluded.ordinal, label = excluded.label, imagePath = excluded.imagePath,
       region = excluded.region, rotation = excluded.rotation,
       width = excluded.width, height = excluded.height`,
  ).run({ ...row, label: row.label ?? null, region: row.region ?? null });
}

export function putPassage(db: Database.Database, row: PassageRow): void {
  db.prepare(
    `INSERT INTO passages(id, documentId, pageId, ordinal, text, dateFrom, dateTo, confidence)
     VALUES (@id, @documentId, @pageId, @ordinal, @text, @dateFrom, @dateTo, @confidence)
     ON CONFLICT(id) DO UPDATE SET
       pageId = excluded.pageId, ordinal = excluded.ordinal, text = excluded.text,
       dateFrom = excluded.dateFrom, dateTo = excluded.dateTo,
       confidence = excluded.confidence`,
  ).run({ ...row, dateFrom: row.dateFrom ?? null, dateTo: row.dateTo ?? null });
}
