import Database from 'better-sqlite3';
import { decode } from '@msgpack/msgpack';
import type { PersonDoc } from '../domain/types.ts';

/**
 * Reads the Lightroom cloud catalog, `Managed Catalog.mcat`.
 *
 * It is SQLite but not a relational schema: `docs` joins `revs`, and `revs.content`
 * holds MessagePack. SQLite reports that blob under the TEXT storage class, so the
 * driver hands back a lossily-decoded string — reading it as hex and rebuilding the
 * buffer is the only way to recover the original bytes. None of this is documented
 * by Adobe; re-verify after a Lightroom update.
 */
export type Doc = Record<string, unknown>;

export const rec = (v: unknown): Doc | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Doc) : null;
export const str = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null;
export const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/** Adobe stores several EXIF values as [numerator, denominator]. */
export const ratio = (v: unknown): number | null => {
  if (Array.isArray(v) && v.length === 2) {
    const [n, d] = v;
    if (typeof n === 'number' && typeof d === 'number' && d !== 0) return n / d;
  }
  return num(v);
};

const shortId = (fullDocId: string): string => fullDocId.slice(fullDocId.lastIndexOf('/') + 1);

interface Row {
  readonly id: string;
  readonly subtype: string | null;
  readonly hx: string;
}

export interface AlbumRow {
  readonly id: string;
  readonly subtype: string;
  readonly name: string;
  readonly parentId: string | null;
}

export class CloudCatalog {
  readonly #db: Database.Database;

  constructor(snapshotPath: string) {
    this.#db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  }

  close(): void {
    this.#db.close();
  }

  #rows(type: string): Row[] {
    return this.#db
      .prepare<[string], Row>(
        `SELECT d.fullDocId AS id, d.subtype AS subtype, hex(r.content) AS hx
           FROM docs d
           JOIN revs r ON r.sequence = d.winningRevSequence
          WHERE d.type = ? AND d.deleted = 0`,
      )
      .all(type);
  }

  static decode(hx: string): Doc {
    return rec(decode(Buffer.from(hx, 'hex'))) ?? {};
  }

  watermark(): number {
    return this.#db.prepare<[], { max: number | null }>('SELECT MAX(sequence) AS max FROM revs').get()?.max ?? 0;
  }

  albums(): AlbumRow[] {
    const out: AlbumRow[] = [];
    for (const row of this.#rows('album')) {
      const doc = CloudCatalog.decode(row.hx);
      const id = shortId(row.id);
      const parent = rec(doc['parent']);
      const parentId = str(parent?.['id']);
      out.push({
        id,
        subtype: row.subtype ?? '',
        name: str(doc['name']) ?? id,
        parentId: parentId === null ? null : shortId(parentId),
      });
    }
    return out;
  }

  people(): PersonDoc[] {
    const out: PersonDoc[] = [];
    for (const row of this.#rows('asset')) {
      if (row.subtype !== 'person') continue;
      out.push({ id: shortId(row.id), name: str(CloudCatalog.decode(row.hx)['name']) });
    }
    return out;
  }

  /** Full asset documents keyed by asset id, for the ids given. */
  assetDocs(ids: ReadonlySet<string>): Map<string, Doc> {
    const out = new Map<string, Doc>();
    for (const row of this.#rows('asset')) {
      if (row.subtype !== 'image' && row.subtype !== 'video') continue;
      const id = shortId(row.id);
      if (!ids.has(id)) continue;
      out.set(id, CloudCatalog.decode(row.hx));
    }
    return out;
  }
}
