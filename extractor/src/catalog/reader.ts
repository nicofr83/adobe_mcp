import Database from 'better-sqlite3';
import { decode } from '@msgpack/msgpack';
import type { AlbumDoc, AlbumSubtype, AssetDoc, Coverage, Membership, PersonDoc } from '../domain/types.ts';

/** Undocumented Adobe payloads: everything arrives as unknown and is narrowed here. */
type Doc = Record<string, unknown>;

const asRecord = (value: unknown): Doc | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Doc) : null;

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const asNumber = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** `fullDocId` is namespaced; only the last segment is referenced by other documents. */
const shortId = (fullDocId: string): string => fullDocId.slice(fullDocId.lastIndexOf('/') + 1);

const refId = (value: unknown): string | null => {
  const id = asString(asRecord(value)?.['id']);
  return id === null ? null : shortId(id);
};

interface Row {
  readonly id: string;
  readonly subtype: string | null;
  readonly hx: string;
}

export class CatalogReader {
  readonly #db: Database.Database;

  constructor(snapshotPath: string) {
    this.#db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  }

  close(): void {
    this.#db.close();
  }

  /**
   * `revs.content` holds MessagePack, but SQLite reports it under the TEXT storage
   * class, so the driver hands back a lossily-decoded string. Reading it as hex and
   * rebuilding the buffer is the only way to get the original bytes back.
   */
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

  static #decode(hx: string): Doc {
    return asRecord(decode(Buffer.from(hx, 'hex'))) ?? {};
  }

  /** Highest rev sequence in the snapshot — the watermark a later incremental run resumes from. */
  watermark(): number {
    const row = this.#db.prepare<[], { max: number | null }>('SELECT MAX(sequence) AS max FROM revs').get();
    return row?.max ?? 0;
  }

  readAlbums(): AlbumDoc[] {
    const allowed = new Set<AlbumSubtype>(['collection', 'collection_set', 'topic', 'cluster']);
    const out: AlbumDoc[] = [];
    for (const row of this.#rows('album')) {
      const subtype = row.subtype as AlbumSubtype;
      if (!allowed.has(subtype)) continue;
      const doc = CatalogReader.#decode(row.hx);
      const id = shortId(row.id);
      out.push({
        id,
        subtype,
        name: asString(doc['name']) ?? id,
        parentId: refId(doc['parent']),
        hideInOrganize: doc['hideInOrganize'] === true,
        isStory: asRecord(doc['story']) !== null,
      });
    }
    return out;
  }

  readAssets(namedFaceIds: ReadonlySet<string> = new Set()): AssetDoc[] {
    const out: AssetDoc[] = [];
    for (const row of this.#rows('asset')) {
      if (row.subtype !== 'image' && row.subtype !== 'video') continue;
      const doc = CatalogReader.#decode(row.hx);
      const source = asRecord(doc['importSource']) ?? {};
      out.push({
        id: shortId(row.id),
        subtype: row.subtype,
        captureDate: asString(doc['captureDate']),
        fileName: asString(source['fileName']),
        fileSize: asNumber(source['fileSize']),
        sha256: asString(source['sha256']),
        contentType: asString(source['contentType']),
        ...CatalogReader.#coverage(doc, namedFaceIds),
      });
    }
    return out;
  }

  /** Cheap flags computed while the document is already decoded. */
  static #coverage(doc: Doc, namedFaceIds: ReadonlySet<string>): Coverage {
    const xmp = asRecord(doc['xmp']);
    const location = asRecord(doc['location']);
    const firstOf = (container: unknown): Doc | null => {
      const map = asRecord(container);
      if (!map) return null;
      for (const v of Object.values(map)) {
        const entry = asRecord(v);
        if (entry) return entry;
      }
      return null;
    };
    const flag = asString(firstOf(doc['reviews'])?.['flag']);
    const regionList = asRecord(asRecord(asRecord(xmp?.['mwg-rs'])?.['Regions'])?.['RegionList']);
    return {
      hasRating: (asNumber(firstOf(doc['ratings'])?.['rating']) ?? 0) > 0,
      hasFlag: flag === 'pick' || flag === 'reject',
      hasGps: asNumber(location?.['latitude']) !== null,
      hasPlaceNames: asString(location?.['city']) !== null || asString(location?.['country']) !== null,
      hasFaces: regionList !== null,
      hasNamedFaces:
        regionList !== null && Object.keys(regionList).some((faceId) => namedFaceIds.has(faceId)),
      hasKeywords: asRecord(asRecord(xmp?.['dc'])?.['subject']) !== null,
      hasAutoTags: asRecord(asRecord(doc['autoTags'])?.['tags']) !== null,
      hasDevelop: asString(asRecord(doc['develop'])?.['xmpCameraRaw']) !== null,
    };
  }

  readMemberships(): Membership[] {
    const out: Membership[] = [];
    for (const row of this.#rows('album_asset')) {
      const doc = CatalogReader.#decode(row.hx);
      const albumId = refId(doc['album']);
      const assetId = refId(doc['asset']);
      if (albumId && assetId) out.push({ albumId, assetId });
    }
    return out;
  }

  /**
   * Full decoded documents for the given assets. The plan only needs a handful of
   * fields, but writing metadata needs everything, so this is deliberately separate
   * and takes an id filter — decoding all 42 975 payloads at once is wasteful.
   */
  readRawAssetDocs(ids: ReadonlySet<string>): Map<string, Record<string, unknown>> {
    const out = new Map<string, Record<string, unknown>>();
    for (const row of this.#rows('asset')) {
      if (row.subtype !== 'image' && row.subtype !== 'video') continue;
      const id = shortId(row.id);
      if (!ids.has(id)) continue;
      out.set(id, CatalogReader.#decode(row.hx));
    }
    return out;
  }

  /** Face clusters. Only a small minority carry a name, and only those are worth exporting. */
  readPeople(): PersonDoc[] {
    const out: PersonDoc[] = [];
    for (const row of this.#rows('asset')) {
      if (row.subtype !== 'person') continue;
      const doc = CatalogReader.#decode(row.hx);
      out.push({ id: shortId(row.id), name: asString(doc['name']) });
    }
    return out;
  }
}
