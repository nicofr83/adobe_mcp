import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/**
 * Copies the live catalog with SQLite's online backup API.
 *
 * Lightroom keeps `Managed Catalog.mcat` open in WAL mode whenever it runs, so a
 * plain `cp` can capture a torn database — pages from before and after a commit.
 * The backup API walks the source under a read lock and produces a consistent
 * file even while Lightroom writes. The source is opened read-only; nothing in
 * this project ever writes to Lightroom's own catalog.
 */
export async function snapshotCatalog(source: string, destination: string): Promise<void> {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.rmSync(destination, { force: true });

  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destination);
  } finally {
    db.close();
  }
}
