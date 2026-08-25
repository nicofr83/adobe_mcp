import fs from 'node:fs';
import path from 'node:path';
import { captureYear, resolveOriginalPath } from '../domain/paths.ts';
import type { AlbumDoc, AssetDoc, Membership, PlannedAsset } from '../domain/types.ts';
import { buildAlbumTree, type AlbumNode } from './albumTree.ts';
import { choosePrimaryAlbum, isUserAlbum, type AlbumStats } from './primaryAlbum.ts';
import { makeUniqueFileName } from './sanitize.ts';

/** Folder for assets whose primary album has no parent set. */
const ROOT_BUCKET = '_root';
/** Folder for assets that belong to no user album at all — a to-sort pile. */
const UNFILED_BUCKET = 'a_deplacer';

export interface PlanInput {
  readonly albums: readonly AlbumDoc[];
  readonly assets: readonly AssetDoc[];
  readonly memberships: readonly Membership[];
  readonly originalsRoot: string;
  readonly exportRoot: string;
  /** Injected so the plan stays testable without a 144 GB cache on disk. */
  readonly exists?: (p: string) => boolean;
}

export interface Plan {
  readonly planned: readonly PlannedAsset[];
  readonly tree: ReadonlyMap<string, AlbumNode>;
  readonly albumSizes: ReadonlyMap<string, number>;
}

export function buildPlan(input: PlanInput): Plan {
  const { albums, assets, memberships, originalsRoot, exportRoot } = input;
  const exists = input.exists ?? ((p: string) => fs.existsSync(p));

  const tree = buildAlbumTree(albums);
  const byId = new Map(albums.map((a) => [a.id, a]));

  const albumSizes = new Map<string, number>();
  const albumsOfAsset = new Map<string, string[]>();
  for (const { albumId, assetId } of memberships) {
    albumSizes.set(albumId, (albumSizes.get(albumId) ?? 0) + 1);
    const list = albumsOfAsset.get(assetId);
    if (list) list.push(albumId);
    else albumsOfAsset.set(assetId, [albumId]);
  }

  // Sorting by asset id keeps file-collision suffixes stable between runs.
  const ordered = [...assets].sort((a, b) => a.id.localeCompare(b.id));
  const takenPerFolder = new Map<string, Set<string>>();
  const planned: PlannedAsset[] = [];

  for (const asset of ordered) {
    const memberIds = (albumsOfAsset.get(asset.id) ?? []).slice().sort();
    const candidates: AlbumStats[] = [];
    for (const id of memberIds) {
      const album = byId.get(id);
      if (album) candidates.push({ album, size: albumSizes.get(id) ?? 0 });
    }

    const choice = choosePrimaryAlbum(candidates);
    const node = choice.albumId ? tree.get(choice.albumId) : undefined;

    const segments = node
      ? node.segments.length > 1
        ? [...node.segments]
        : [ROOT_BUCKET, ...node.segments]
      : [UNFILED_BUCKET, captureYear(asset.captureDate)];

    const folder = segments.join('/');
    let taken = takenPerFolder.get(folder);
    if (!taken) {
      taken = new Set<string>();
      takenPerFolder.set(folder, taken);
    }

    const sourcePath = resolveOriginalPath(originalsRoot, asset);
    const wanted = asset.fileName ?? `${asset.id}.bin`;
    const fileName = makeUniqueFileName(taken, wanted);

    planned.push({
      assetId: asset.id,
      subtype: asset.subtype,
      captureDate: asset.captureDate,
      sourcePath,
      targetPath: path.join(exportRoot, ...segments, fileName),
      primaryAlbumId: choice.albumId,
      primaryAlbumPath: node?.cloudPath ?? null,
      rule: choice.rule,
      albumIds: memberIds.filter((id) => {
        const album = byId.get(id);
        return album !== undefined && isUserAlbum(album);
      }),
      fileSize: asset.fileSize,
      sha256: asset.sha256,
      missingSource: sourcePath === null || !exists(sourcePath),
      renamed: fileName !== wanted,
      hasRating: asset.hasRating,
      hasFlag: asset.hasFlag,
      hasGps: asset.hasGps,
      hasPlaceNames: asset.hasPlaceNames,
      hasFaces: asset.hasFaces,
      hasNamedFaces: asset.hasNamedFaces,
      hasKeywords: asset.hasKeywords,
      hasAutoTags: asset.hasAutoTags,
      hasDevelop: asset.hasDevelop,
    });
  }

  return { planned, tree, albumSizes };
}
