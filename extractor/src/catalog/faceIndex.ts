import Database from 'better-sqlite3';
import type { PersonDoc } from '../domain/types.ts';

/**
 * Face names are not reachable from the main catalog alone.
 *
 * An asset's `xmp['mwg-rs'].Regions.RegionList` is keyed by **face id**, not by
 * person id, and the main catalog holds no face-to-person mapping. That mapping
 * lives in a second SQLite file beside the catalog, `Managed Catalog.wfindex`, in a
 * `faces(faceId, assetId, personId)` table. Only after joining both files does a
 * region get a name: doing it from the catalog alone yields zero names for all
 * 32 723 regions, which is what this project did until it was measured.
 */
export class FaceIndexReader {
  readonly #db: Database.Database;

  constructor(snapshotPath: string) {
    this.#db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  }

  close(): void {
    this.#db.close();
  }

  /** Face id to person id, for every face the index knows. */
  faceToPerson(): Map<string, string> {
    const rows = this.#db
      .prepare<[], { faceId: string | null; personId: string | null }>(
        'SELECT faceId, personId FROM faces',
      )
      .all();
    const out = new Map<string, string>();
    for (const row of rows) {
      if (row.faceId !== null && row.personId !== null) out.set(row.faceId, row.personId);
    }
    return out;
  }
}

/** Face id to display name, for the named people only. */
export function buildFaceNames(
  faceToPerson: ReadonlyMap<string, string>,
  people: readonly PersonDoc[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const person of people) {
    if (person.name !== null) names.set(person.id, person.name);
  }
  const out = new Map<string, string>();
  for (const [faceId, personId] of faceToPerson) {
    const name = names.get(personId);
    if (name !== undefined) out.set(faceId, name);
  }
  return out;
}
