import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/**
 * Reads the Lightroom Classic catalog for the one thing only it has: what the user
 * has changed since the import. Ratings and keywords edited in Classic are newer
 * than anything the cloud catalog knows.
 *
 * Photos are keyed by absolute file path, which is the only link between the two
 * catalogs — there is no shared identifier.
 */
export interface ClassicPhoto {
  readonly path: string;
  readonly rating: number | null;
  readonly pick: number | null;
  readonly keywords: readonly string[];
}

/** Classic buries the `.lrcat` in a bundle whose name it derives from user input. */
export function findClassicCatalog(root: string): string | null {
  if (!fs.existsSync(root)) return null;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) break;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.lrcat')) return full;
    }
  }
  return null;
}

export class ClassicCatalog {
  readonly #db: Database.Database;

  constructor(snapshotPath: string) {
    this.#db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  }

  close(): void {
    this.#db.close();
  }

  photos(): Map<string, ClassicPhoto> {
    const rows = this.#db
      .prepare<[], { p: string; rating: number | null; pick: number | null }>(
        `SELECT r.absolutePath || f.pathFromRoot || fi.baseName || '.' || fi.extension AS p,
                i.rating AS rating, i.pick AS pick
           FROM AgLibraryRootFolder r
           JOIN AgLibraryFolder f ON f.rootFolder = r.id_local
           JOIN AgLibraryFile fi ON fi.folder = f.id_local
           JOIN Adobe_images i ON i.rootFile = fi.id_local`,
      )
      .all();

    const keywords = new Map<string, string[]>();
    try {
      const kwRows = this.#db
        .prepare<[], { p: string; name: string }>(
          `SELECT r.absolutePath || f.pathFromRoot || fi.baseName || '.' || fi.extension AS p,
                  k.name AS name
             FROM AgLibraryKeywordImage ki
             JOIN AgLibraryKeyword k ON k.id_local = ki.tag
             JOIN Adobe_images i ON i.id_local = ki.image
             JOIN AgLibraryFile fi ON fi.id_local = i.rootFile
             JOIN AgLibraryFolder f ON f.id_local = fi.folder
             JOIN AgLibraryRootFolder r ON r.id_local = f.rootFolder`,
        )
        .all();
      for (const row of kwRows) {
        const list = keywords.get(row.p);
        if (list) list.push(row.name);
        else keywords.set(row.p, [row.name]);
      }
    } catch {
      // A catalog version without these tables still yields ratings.
    }

    const out = new Map<string, ClassicPhoto>();
    for (const row of rows) {
      out.set(row.p, {
        path: row.p,
        rating: row.rating,
        pick: row.pick,
        keywords: keywords.get(row.p) ?? [],
      });
    }
    return out;
  }
}
