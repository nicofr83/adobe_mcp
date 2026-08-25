import type { AlbumDoc, PrimaryRule } from '../domain/types.ts';

export interface AlbumStats {
  readonly album: AlbumDoc;
  /** Number of assets in the album, used to break ties toward the narrower album. */
  readonly size: number;
}

export interface PrimaryChoice {
  readonly albumId: string | null;
  readonly rule: PrimaryRule;
}

/**
 * A user album is one the person made — every `collection`.
 *
 * `topic` and `cluster` are the only album subtypes Lightroom generates on its own.
 * `hideInOrganize` and `story` are tempting to exclude but must not be: the first
 * only means "hidden from the Organize view" and the second only means "a web
 * gallery is configured", both of which a person sets on their own albums. Treating
 * them as generated dropped 23 878 memberships in this library, including albums
 * named `1970 -> 1979` and `Importants`.
 */
export function isUserAlbum(album: AlbumDoc): boolean {
  return album.subtype === 'collection';
}

/**
 * Picks the single album whose folder will hold the photo on disk.
 *
 * 69 % of this library's assets sit in more than one album, but the folder tree can
 * only express one. The remaining memberships survive as hierarchical keywords, so
 * this choice decides where a file *lives*, not what it belongs to.
 *
 * The rule, in order:
 *  1. only one candidate — take it;
 *  2. prefer an album nested in a set over a root album, because the root albums in
 *     this library are catch-alls (`all pics`, `Nico Iphone`) and the nested one is
 *     the meaningful one;
 *  3. prefer the smallest album, on the reasoning that the narrower album is the
 *     more specific one;
 *  4. lowest name, then lowest id.
 *
 * Steps 3 and 4 exist so the result never depends on iteration order: the same
 * catalog must always produce the same tree.
 */
export function choosePrimaryAlbum(candidates: readonly AlbumStats[]): PrimaryChoice {
  const users = candidates.filter((c) => isUserAlbum(c.album));
  if (users.length === 0) return { albumId: null, rule: 'unfiled' };
  if (users.length === 1) return { albumId: users[0]!.album.id, rule: 'only-album' };

  const nested = users.filter((c) => c.album.parentId !== null);
  if (nested.length === 1) return { albumId: nested[0]!.album.id, rule: 'nested-over-root' };

  const pool = nested.length > 1 ? nested : users;
  const smallest = Math.min(...pool.map((c) => c.size));
  const tied = pool.filter((c) => c.size === smallest);
  if (tied.length === 1) return { albumId: tied[0]!.album.id, rule: 'smallest-album' };

  const sorted = [...tied].sort(
    (a, b) => a.album.name.localeCompare(b.album.name, 'en') || a.album.id.localeCompare(b.album.id),
  );
  return { albumId: sorted[0]!.album.id, rule: 'name-order' };
}
