/**
 * Why a photograph has no proposal.
 *
 * An absent row in `proposals` says nothing: it reads the same whether the
 * album was never reached, the logbook never named it, or the mentions were
 * too thin to call a stay. The reason exists only inside the pass, at the
 * moment the decision is taken, so it is written down there or not at all.
 */
import type { Candidate } from './bracket.ts';
import type { AlbumPhoto, Proposal } from './propose.ts';

/**
 * A closed set — every value is reachable from `windowForAlbum`, and a doubt
 * a reader cannot act on is not worth storing.
 */
export type UnresolvedReason =
  /** Nothing in the album name identifies a place. `1999`, `divers`. */
  | 'no-place-in-name'
  /** The album's years lie outside the logbook's own span, so no entry can ever match. */
  | 'out-of-logbook-period'
  /** The place is named and located, and the boat never sailed into its box. The Maldives. */
  | 'place-not-on-track'
  /** The boat was there, but too thinly logged to bracket — a fix going by, not a stay. */
  | 'not-a-stay'
  /**
   * The boat called at the place more than once in the album's year, and which
   * stay this album is belongs to a person. `candidates` carries the options.
   */
  | 'several-visits';

export interface Unresolved {
  readonly photoId: string;
  readonly albumPath: string;
  readonly reason: UnresolvedReason;
  /** The stays this album could be, when the reason is `several-visits`. */
  readonly candidates: readonly Candidate[] | null;
}

/**
 * The photos of an album that came out of the pass with no proposal.
 *
 * `reason` is the album's, not the photo's: the pass fails per album, and every
 * photo it leaves behind fails for the same cause.
 */
export function unresolvedForAlbum(
  albumPath: string,
  photos: readonly AlbumPhoto[],
  proposals: readonly Proposal[],
  reason: UnresolvedReason | null,
  candidates: readonly Candidate[] | null = null,
): Unresolved[] {
  const proposed = new Set(proposals.map((p) => p.photoId));
  const missing = photos.filter((p) => !proposed.has(p.id));

  if (reason === null) {
    // The album bracketed, and proposeForAlbum emits one proposal per photo.
    // A gap is a bug upstream, and a row with no reason would bury it in a
    // list of doubts nobody can resolve.
    if (missing.length > 0) {
      throw new Error(
        `${albumPath}: ${missing.length} photos with neither a proposal nor a reason`,
      );
    }
    return [];
  }

  return missing.map((p) => ({ photoId: p.id, albumPath, reason, candidates }));
}

/**
 * The doubts that survive every album's verdict.
 *
 * A photograph belongs to as many as four albums, and the pass judges each one
 * on its own: the same photo brackets in `2002-19 Vers Martinique` and fails as
 * `not-a-stay` in `2002-21 BVI`. A proposal outranks a doubt — it is the better
 * answer, and which album happened to be walked last must not decide.
 *
 * One row per photo, since that is what the store holds; the first album to
 * raise the doubt keeps it, and its reason is as true as any other's.
 */
export function reconcile(
  proposals: readonly Proposal[],
  doubts: readonly Unresolved[],
): Unresolved[] {
  const proposed = new Set(proposals.map((p) => p.photoId));
  const kept = new Map<string, Unresolved>();
  for (const d of doubts) {
    if (proposed.has(d.photoId) || kept.has(d.photoId)) continue;
    kept.set(d.photoId, d);
  }
  return [...kept.values()];
}
