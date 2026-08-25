import Database from 'better-sqlite3';
import { CONTENT_SCHEMA } from './schema.ts';

export interface OcrRow {
  readonly sha256: string;
  readonly text: string;
  readonly lang: string | null;
  readonly blocks: number;
}

export interface VisualRow {
  readonly sha256: string;
  readonly dhash: bigint;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly colorName: string;
}

export interface EmbeddingRow {
  readonly sha256: string;
  readonly model: string;
  readonly dim: number;
  readonly scale: number;
  readonly vec: Buffer;
}

export function openContentStore(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(CONTENT_SCHEMA);
  return db;
}

/**
 * The one place the content store is opened for reading.
 *
 * Every reader goes through here so the read-only flag is asserted once, on a
 * function under test, rather than repeated at each call site where a later
 * edit could quietly drop it. An hour of compute sits behind this handle and no
 * reader has any business writing to it.
 */
export function openContentReader(path: string): Database.Database {
  return new Database(path, { readonly: true, fileMustExist: true });
}

const now = (): string => new Date().toISOString();

export function putOcr(db: Database.Database, row: OcrRow): void {
  db.prepare(
    `INSERT INTO ocr(sha256, text, lang, blocks, createdAt) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET text = excluded.text, lang = excluded.lang,
         blocks = excluded.blocks, createdAt = excluded.createdAt`,
  ).run(row.sha256, row.text, row.lang, row.blocks, now());
}

export function putVisual(db: Database.Database, row: VisualRow): void {
  db.prepare(
    `INSERT INTO visual(sha256, dhash, r, g, b, colorName, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET dhash = excluded.dhash, r = excluded.r, g = excluded.g,
         b = excluded.b, colorName = excluded.colorName, createdAt = excluded.createdAt`,
  ).run(
    row.sha256,
    // dhash comes from the Swift helper as an unsigned 64-bit value, but SQLite's
    // INTEGER is signed 64-bit and better-sqlite3 throws for anything above
    // 2^63-1 — about half of all hashes. Reinterpret the bit pattern as signed on
    // the way in; readers mask back to unsigned with `& 0xffffffffffffffffn`.
    BigInt.asIntN(64, row.dhash),
    row.r,
    row.g,
    row.b,
    row.colorName,
    now(),
  );
}

export function putEmbedding(db: Database.Database, row: EmbeddingRow): void {
  db.prepare(
    `INSERT INTO embeddings(sha256, model, dim, scale, vec, createdAt) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET model = excluded.model, dim = excluded.dim,
         scale = excluded.scale, vec = excluded.vec, createdAt = excluded.createdAt`,
  ).run(row.sha256, row.model, row.dim, row.scale, row.vec, now());
}

export function knownShas(
  db: Database.Database,
  table: 'ocr' | 'visual' | 'embeddings',
): Set<string> {
  const rows = db.prepare(`SELECT sha256 FROM ${table}`).pluck().all() as string[];
  return new Set(rows);
}
