import type BetterSqlite3 from 'better-sqlite3';

/**
 * Reads the derived stores for the review interface.
 *
 * Everything here is READ-ONLY. `dating.db` and `mcp-index.db` are rebuilt from
 * scratch by their passes, so a human decision written to either is gone at the
 * next build. Corrections go to `data/annotations/`, through the validating
 * writer, and the pass is re-run.
 */

/** The closed set the dating pass may give for having nothing to say. */
export type Reason =
  | 'not-a-stay'
  | 'place-not-on-track'
  | 'no-place-in-name'
  | 'out-of-logbook-period'
  | 'several-visits';

/** One stay an ambiguous album could be. */
export interface Candidate {
  readonly place: string;
  readonly from: string;
  readonly to: string;
  readonly fixes: number;
}

export interface AlbumSummary {
  readonly albumPath: string;
  readonly doubts: number;
  readonly proposals: number;
  /** The reasons present in this album, commonest first. One album usually has one. */
  readonly reasons: readonly { readonly reason: Reason; readonly count: number }[];
}

/**
 * A photograph as the reviewer sees it.
 *
 * `captureDate` is a READING — what the file says. `proposal` is an INFERENCE.
 * They are separate fields and never merged into one date, because the interface
 * is the last place that distinction could be lost.
 */
export interface ReviewPhoto {
  readonly photoId: string;
  readonly path: string;
  readonly fileName: string;
  readonly captureDate: string | null;
  readonly dateSource: string | null;
  readonly proposal: ProposalView | null;
  readonly doubt: Reason | null;
}

export interface ProposalView {
  readonly date: string | null;
  readonly dateSource: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly positionSource: string | null;
  readonly spanHours: number | null;
  readonly confidence: string;
  /** The log entries the date was interpolated between. Empty when nothing supports it. */
  readonly evidence: readonly string[];
}

interface Stores {
  readonly dating: BetterSqlite3.Database;
  readonly index: BetterSqlite3.Database;
  readonly documents: BetterSqlite3.Database;
}

/**
 * Every album holding a doubt or a proposal, with its reasons.
 *
 * Grouped by album because that is how the work actually divides: a whole album
 * is usually held up by one cause, and one decision often settles all of it.
 */
export function albumsInReview(s: Stores): AlbumSummary[] {
  const doubts = s.dating.prepare(
    'SELECT albumPath, reason, count(*) n FROM unresolved GROUP BY albumPath, reason',
  ).all() as { albumPath: string; reason: Reason; n: number }[];

  // A proposal carries no album, so the album comes from the index by photo.
  const proposals = s.dating.prepare('SELECT photoId FROM proposals').all() as { photoId: string }[];
  const byAlbum = new Map<string, number>();
  if (proposals.length > 0) {
    const marks = proposals.map(() => '?').join(',');
    const rows = s.index.prepare(
      `SELECT albumPath, count(*) n FROM photos WHERE cloudAssetId IN (${marks}) GROUP BY albumPath`,
    ).all(...proposals.map((p) => p.photoId)) as { albumPath: string; n: number }[];
    for (const r of rows) byAlbum.set(r.albumPath, r.n);
  }

  const albums = new Map<string, { doubts: number; reasons: Map<Reason, number> }>();
  for (const d of doubts) {
    const entry = albums.get(d.albumPath) ?? { doubts: 0, reasons: new Map<Reason, number>() };
    entry.doubts += d.n;
    entry.reasons.set(d.reason, (entry.reasons.get(d.reason) ?? 0) + d.n);
    albums.set(d.albumPath, entry);
  }
  for (const path of byAlbum.keys()) {
    if (!albums.has(path)) albums.set(path, { doubts: 0, reasons: new Map<Reason, number>() });
  }

  return [...albums.entries()]
    .map(([albumPath, e]) => ({
      albumPath,
      doubts: e.doubts,
      proposals: byAlbum.get(albumPath) ?? 0,
      reasons: [...e.reasons.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.doubts + b.proposals - (a.doubts + a.proposals));
}

/** The photographs of one album, each with its proposal or its doubt, never both. */
export function albumPhotos(s: Stores, albumPath: string): ReviewPhoto[] {
  const photos = s.index.prepare(
    `SELECT cloudAssetId, path, captureDate, dateSource FROM photos
      WHERE albumPath = ? ORDER BY path`,
  ).all(albumPath) as {
    cloudAssetId: string; path: string; captureDate: string | null; dateSource: string | null;
  }[];
  if (photos.length === 0) return [];

  const marks = photos.map(() => '?').join(',');
  const ids = photos.map((p) => p.cloudAssetId);
  const proposals = new Map<string, ProposalView>();
  for (const r of s.dating.prepare(
    `SELECT photoId, date, dateSource, latitude, longitude, positionSource, spanHours,
            confidence, evidence FROM proposals WHERE photoId IN (${marks})`,
  ).all(...ids) as Record<string, unknown>[]) {
    proposals.set(String(r['photoId']), {
      date: (r['date'] as string | null),
      dateSource: String(r['dateSource']),
      latitude: (r['latitude'] as number | null),
      longitude: (r['longitude'] as number | null),
      positionSource: (r['positionSource'] as string | null),
      spanHours: (r['spanHours'] as number | null),
      confidence: String(r['confidence']),
      evidence: JSON.parse(String(r['evidence'] ?? '[]')) as string[],
    });
  }
  const doubts = new Map<string, Reason>();
  for (const r of s.dating.prepare(
    `SELECT photoId, reason FROM unresolved WHERE photoId IN (${marks})`,
  ).all(...ids) as { photoId: string; reason: Reason }[]) doubts.set(r.photoId, r.reason);

  return photos.map((p) => ({
    photoId: p.cloudAssetId,
    path: p.path,
    fileName: p.path.slice(p.path.lastIndexOf('/') + 1),
    captureDate: p.captureDate,
    dateSource: p.dateSource,
    proposal: proposals.get(p.cloudAssetId) ?? null,
    doubt: doubts.get(p.cloudAssetId) ?? null,
  }));
}

export interface EvidenceEntry {
  readonly id: string;
  readonly date: string;
  readonly time: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly remark: string | null;
}

/**
 * The log entries a proposal was interpolated between.
 *
 * A date is worth nothing without them: the reader has to be able to see what
 * the book actually said and disagree with the arithmetic.
 */
export function evidenceFor(s: Stores, ids: readonly string[]): EvidenceEntry[] {
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(',');
  return s.documents.prepare(
    `SELECT id, date, time, latitude, longitude, remark FROM log_entries
      WHERE id IN (${marks}) ORDER BY date, coalesce(time, '00:00')`,
  ).all(...ids) as EvidenceEntry[];
}

/**
 * The stays an album could be, when the logbook offers more than one.
 *
 * Album-wide rather than per photograph: the ambiguity is the album's, every
 * photograph in it inherits the same options, and repeating them on each of a
 * hundred and ten thumbnails would say nothing extra.
 */
export function candidatesFor(s: Stores, albumPath: string): Candidate[] {
  const rows = s.dating.prepare(
    'SELECT DISTINCT candidates FROM unresolved WHERE albumPath = ? AND candidates IS NOT NULL',
  ).all(albumPath) as { candidates: string }[];
  return rows.flatMap((r) => JSON.parse(r.candidates) as Candidate[]);
}
