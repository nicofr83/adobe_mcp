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

/**
 * Why a photograph has no proposal.
 *
 * An absent row in `photo_proposals` says nothing on its own — it reads the
 * same whether the pass never reached the album, the logbook never named it, or
 * the mentions were too thin to call a stay. The reason exists only inside the
 * dating pass, at the moment the decision is taken, and this carries it through
 * to the index so a reader can ask which photographs are in doubt and why.
 */
export interface Doubt {
  readonly albumPath: string;
  /** `not-a-stay` · `album-not-in-logbook` · `no-place-in-name` · `out-of-logbook-period`. */
  readonly reason: string;
}

/**
 * Reads the doubts, keyed by `cloudAssetId`, on the same terms as the proposals.
 *
 * A store written before `unresolved` existed is not a broken store: several
 * runs of the dating pass predate the table, and a build must come through one
 * of those with an empty map rather than an error.
 */
export function loadDoubts(datingPath: string): Map<string, Doubt> | null {
  if (!fs.existsSync(datingPath)) return null;
  const db = new Database(datingPath, { readonly: true, fileMustExist: true });
  try {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'unresolved'")
      .get();
    const out = new Map<string, Doubt>();
    if (exists === undefined) return out;
    const rows = db
      .prepare('SELECT photoId, albumPath, reason FROM unresolved')
      .all() as { photoId: string; albumPath: string; reason: string }[];
    for (const { photoId, ...rest } of rows) out.set(photoId, rest);
    return out;
  } finally {
    db.close();
  }
}
