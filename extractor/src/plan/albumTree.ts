import type { AlbumDoc } from '../domain/types.ts';
import { makeUniqueName, sanitizeName } from './sanitize.ts';

export interface AlbumNode {
  readonly album: AlbumDoc;
  /** Sanitized, collision-free path segments from the export root, e.g. ['2015', 'zoo']. */
  readonly segments: readonly string[];
  /** Human-readable cloud path, used for keywords and reports. */
  readonly cloudPath: string;
}

/**
 * The cloud hierarchy is two levels — a `collection_set` holding `collection`s —
 * but two sets are nested one level deeper, so the builder walks parents rather
 * than assuming a fixed depth. Depth beyond the set/album pair is flattened into
 * the path, which keeps the folder tree a faithful mirror.
 */
export function buildAlbumTree(albums: readonly AlbumDoc[]): Map<string, AlbumNode> {
  const byId = new Map(albums.map((a) => [a.id, a]));

  // Sorting by id makes collision suffixes deterministic across runs.
  const ordered = [...albums].sort((a, b) => a.id.localeCompare(b.id));
  const takenByParent = new Map<string, Set<string>>();
  const nameOf = new Map<string, string>();

  for (const album of ordered) {
    const parentKey = album.parentId ?? '__root';
    let taken = takenByParent.get(parentKey);
    if (!taken) {
      taken = new Set<string>();
      takenByParent.set(parentKey, taken);
    }
    nameOf.set(album.id, makeUniqueName(taken, sanitizeName(album.name, album.id)));
  }

  const chain = (album: AlbumDoc): AlbumDoc[] => {
    const out: AlbumDoc[] = [];
    const seen = new Set<string>();
    let cursor: AlbumDoc | undefined = album;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      out.unshift(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return out;
  };

  const nodes = new Map<string, AlbumNode>();
  for (const album of albums) {
    const ancestry = chain(album);
    nodes.set(album.id, {
      album,
      segments: ancestry.map((a) => nameOf.get(a.id) ?? a.id),
      cloudPath: ancestry.map((a) => a.name).join('/'),
    });
  }
  return nodes;
}
