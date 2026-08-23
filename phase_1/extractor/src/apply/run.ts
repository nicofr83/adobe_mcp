import fs from 'node:fs';
import path from 'node:path';
import type { PlannedAsset } from '../domain/types.ts';
import { cloneFile, embedBatch, usesSidecarOnly, writeSidecar } from './files.ts';
import { extractMetadata, type ExtractOptions } from './metadata.ts';
import { buildXmp, toSidecar } from './xmp.ts';

export interface ApplyContext {
  /** Full asset documents, keyed by asset id. */
  readonly docs: ReadonlyMap<string, Record<string, unknown>>;
  /** Album cloud paths per asset, e.g. `['2015/zoo', 'all pics']`. */
  readonly albumPaths: ReadonlyMap<string, readonly string[]>;
  /** Face id to person name; see `catalog/faceIndex.ts` for why it is not person id. */
  readonly faceNames: ReadonlyMap<string, string>;
  readonly autoTagThreshold: number;
}

export type ApplyStatus = 'done' | 'skipped-missing' | 'failed';

export interface ApplyResult {
  readonly assetId: string;
  readonly targetPath: string;
  readonly status: ApplyStatus;
  readonly embedded: boolean;
  readonly bytes: number;
  readonly error?: string;
}

/**
 * Clones one planned asset and writes its metadata.
 *
 * Order matters: clone first, then write. Writing into the clone is what makes the
 * copy-on-write blocks diverge, so Lightroom's cached original is never touched.
 */
export async function applyOne(planned: PlannedAsset, context: ApplyContext): Promise<ApplyResult> {
  const base = { assetId: planned.assetId, targetPath: planned.targetPath, embedded: false, bytes: 0 };

  if (planned.missingSource || planned.sourcePath === null) {
    return { ...base, status: 'skipped-missing' };
  }

  try {
    cloneFile(planned.sourcePath, planned.targetPath);

    const doc = context.docs.get(planned.assetId);
    if (doc === undefined) {
      return { ...base, status: 'failed', error: 'no catalog document for this asset' };
    }

    const options: ExtractOptions = {
      albumPaths: context.albumPaths.get(planned.assetId) ?? [],
      faceNames: context.faceNames,
      autoTagThreshold: context.autoTagThreshold,
    };
    const sidecarPath = writeSidecar(
      planned.targetPath,
      toSidecar(buildXmp(extractMetadata(doc, options))),
    );

    const embedded = !usesSidecarOnly(planned.targetPath);
    if (embedded) {
      const failures = await embedBatch([{ targetPath: planned.targetPath, sidecarPath }]);
      const failure = failures[0];
      if (failure) return { ...base, status: 'failed', error: failure.message };
    }

    return { ...base, status: 'done', embedded, bytes: fs.statSync(planned.targetPath).size };
  } catch (error) {
    return { ...base, status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}

export interface SampleSelection {
  readonly folder: string;
  readonly assets: readonly PlannedAsset[];
}

/**
 * Picks the album folder that best exercises the risky paths: sidecar-only raw
 * files and embedded formats side by side, at a size a person can actually check
 * by hand. Deterministic, so a re-run validates the same photos.
 */
export function selectSample(
  planned: readonly PlannedAsset[],
  limit: number,
  /** Restrict the choice to folders whose path contains this text, for targeted checks. */
  folderFilter?: string,
): SampleSelection {
  const byFolder = new Map<string, PlannedAsset[]>();
  for (const p of planned) {
    if (p.missingSource) continue;
    const folder = path.dirname(p.targetPath);
    const list = byFolder.get(folder);
    if (list) list.push(p);
    else byFolder.set(folder, [p]);
  }

  /**
   * A sample proves nothing unless it exercises the risky paths. Ranking on format
   * variety alone once picked an album of astro PNGs with no rating, no GPS, no
   * face and no keyword — 26 files that validated almost nothing. Metadata coverage
   * is what the sample is for, so it dominates the score.
   */
  const score = (assets: readonly PlannedAsset[]): number => {
    const anyOf = (has: (a: PlannedAsset) => boolean): number => (assets.some(has) ? 1 : 0);
    const coverage =
      anyOf((a) => a.hasRating) +
      anyOf((a) => a.hasFlag) +
      anyOf((a) => a.hasGps) +
      anyOf((a) => a.hasPlaceNames) +
      anyOf((a) => a.hasNamedFaces) * 2 +
      anyOf((a) => a.hasKeywords) +
      anyOf((a) => a.hasAutoTags) +
      anyOf((a) => a.hasDevelop);
    const extensions = new Set(assets.map((a) => path.extname(a.targetPath).toLowerCase()));
    const hasRaw = assets.some((a) => usesSidecarOnly(a.targetPath));
    return (
      coverage * 1000 +
      (hasRaw ? 400 : 0) +
      extensions.size * 100 -
      Math.abs(assets.length - limit)
    );
  };

  const ranked = [...byFolder.entries()]
    .filter(([folder]) => folderFilter === undefined || folder.includes(folderFilter))
    .filter(([, assets]) => assets.length >= Math.min(10, limit) || folderFilter !== undefined)
    .sort((a, b) => score(b[1]) - score(a[1]) || a[0].localeCompare(b[0]));

  const best = ranked[0];
  if (!best) return { folder: '', assets: [] };

  const assets = [...best[1]].sort((a, b) => a.assetId.localeCompare(b.assetId));
  // Keep every raw file even if the limit would cut it, since raw is the format the
  // sidecar path exists for and the one most likely to reveal a problem.
  const raws = assets.filter((a) => usesSidecarOnly(a.targetPath));
  const rest = assets.filter((a) => !usesSidecarOnly(a.targetPath));
  return { folder: best[0], assets: [...raws, ...rest.slice(0, Math.max(0, limit - raws.length))] };
}
