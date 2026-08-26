import fs from 'node:fs';
import Database from 'better-sqlite3';

/**
 * A date and a position inferred from the ship's logbook. Never a reading.
 *
 * Kept apart from the photo's own columns all the way through — its own table
 * in the index, its own fields on the tool output — because the moment a
 * proposal is indistinguishable from an EXIF timestamp, nobody can tell which
 * of the two they are looking at, and the proposal wins by looking the same.
 */
export interface Proposal {
  readonly date: string;
  readonly dateSource: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly positionSource: string | null;
  /** The log entry ids the date and position were interpolated between. */
  readonly evidence: readonly string[];
  /** The width of the bracket, in hours. The error bound, stated. */
  readonly spanHours: number | null;
  readonly confidence: string;
}

/**
 * Reads the dating store, keyed by `cloudAssetId`.
 *
 * Not by `photos.id`: `build-index` deletes the index and writes it again, so
 * every row id is reassigned on each build. A proposal keyed by one would
 * reattach itself to a different photograph, silently and plausibly.
 *
 * Opens its own read-only connection rather than `ATTACH`ing onto the build's
 * read-write handle, for the same reason the content store does: an attached
 * database inherits the host connection's mode, and the index build has no
 * business being able to write a proposal.
 *
 * A missing store is a normal path — a fresh clone must produce a working index
 * before anyone has transcribed a logbook — so this returns null, not an error.
 */
export function loadProposals(datingPath: string): Map<string, Proposal> | null {
  if (!fs.existsSync(datingPath)) return null;
  const db = new Database(datingPath, { readonly: true, fileMustExist: true });
  try {
    const rows = db
      .prepare(
        `SELECT photoId, date, dateSource, latitude, longitude, positionSource,
                evidence, spanHours, confidence
           FROM proposals WHERE date IS NOT NULL`,
      )
      .all() as (Omit<Proposal, 'evidence'> & { photoId: string; evidence: string })[];
    const out = new Map<string, Proposal>();
    for (const row of rows) {
      const { photoId, evidence, ...rest } = row;
      out.set(photoId, { ...rest, evidence: JSON.parse(evidence) as string[] });
    }
    return out;
  } finally {
    db.close();
  }
}
