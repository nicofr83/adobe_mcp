import fs from 'node:fs';
import path from 'node:path';
import { applyBatch } from './apply/batch.ts';
import { exiftoolVersion } from './apply/files.ts';
import type { ApplyContext, ApplyResult } from './apply/run.ts';
import { buildFaceNames, FaceIndexReader } from './catalog/faceIndex.ts';
import { CatalogReader } from './catalog/reader.ts';
import { loadConfig, paths } from './config.ts';
import type { PlannedAsset } from './domain/types.ts';
import { buildAlbumTree } from './plan/albumTree.ts';
import { isUserAlbum } from './plan/primaryAlbum.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

const BATCH_SIZE = 250;

/**
 * Progress is appended, never rewritten.
 *
 * `export.jsonl` is 30 MB; rewriting it after every asset would cost more than the
 * work itself and would lose everything if the run were interrupted mid-write.
 * A separate append-only file survives a kill and makes resume a set lookup.
 */
function readProgress(progressPath: string): Map<string, ApplyResult> {
  if (!fs.existsSync(progressPath)) return new Map();
  const out = new Map<string, ApplyResult>();
  for (const line of fs.readFileSync(progressPath, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    try {
      const result = JSON.parse(line) as ApplyResult;
      out.set(result.assetId, result);
    } catch {
      // A half-written final line after a kill; the asset simply gets redone.
    }
  }
  return out;
}

/**
 * Whether a planned asset is already where the plan wants it.
 *
 * The progress log records the path an asset was written to, and the comparison
 * has to include it. Keyed on the id alone, a re-plan after the cloud hierarchy
 * was reorganised reports every asset as done and creates none of the renamed
 * folders — a silent no-op that looks exactly like success. 4 571 assets changed
 * album on 2026-08-27 and not one of them would have moved.
 */
export function isAlreadyApplied(
  previous: ApplyResult | undefined,
  planned: PlannedAsset,
  retryFailed: boolean,
): boolean {
  if (previous === undefined) return false;
  if (previous.targetPath !== planned.targetPath) return false;
  return retryFailed ? previous.status !== 'failed' : true;
}

export async function runApplyAll(options: { readonly retryFailed: boolean }): Promise<void> {
  const config = loadConfig();
  const manifestsDir = paths.manifestsDir(config);
  const manifestPath = path.join(manifestsDir, 'export.jsonl');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No manifest at ${manifestPath}. Run "npm run plan" first.`);
  }

  log(`exiftool ${await exiftoolVersion()}`);

  const planned: PlannedAsset[] = fs
    .readFileSync(manifestPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as PlannedAsset);

  const progressPath = path.join(manifestsDir, 'progress.jsonl');
  const progress = readProgress(progressPath);
  const pending = planned.filter(
    (p) => !isAlreadyApplied(progress.get(p.assetId), p, options.retryFailed),
  );
  const totalBytes = pending.reduce((sum, p) => sum + (p.fileSize ?? 0), 0);
  log(
    `\n${planned.length} planned, ${planned.length - pending.length} already applied, ` +
      `${pending.length} to do (${(totalBytes / 1e9).toFixed(1)} GB)`,
  );
  if (pending.length === 0) {
    log('nothing to do.');
    return;
  }

  const reader = new CatalogReader(paths.snapshot(config));
  const stream = fs.createWriteStream(progressPath, { flags: 'a' });
  const counts = { done: 0, failed: 0, skipped: 0 };
  const startedAt = process.hrtime.bigint();

  try {
    const tree = buildAlbumTree(reader.readAlbums());
    const faceIndex = new FaceIndexReader(paths.faceIndexSnapshot(config));
    let faceNames: Map<string, string>;
    try {
      faceNames = buildFaceNames(faceIndex.faceToPerson(), reader.readPeople());
    } finally {
      faceIndex.close();
    }
    log(`face index: ${faceNames.size} named faces`);

    const autoTagThreshold = Number(process.env['LR_AUTOTAG_THRESHOLD'] ?? 70);
    log(`auto-tag threshold: ${autoTagThreshold}\n`);

    for (let start = 0; start < pending.length; start += BATCH_SIZE) {
      const batch = pending.slice(start, start + BATCH_SIZE);
      const ids = new Set(batch.map((p) => p.assetId));

      const context: ApplyContext = {
        docs: reader.readRawAssetDocs(ids),
        albumPaths: new Map(
          batch.map((asset) => [
            asset.assetId,
            asset.albumIds.flatMap((id) => {
              const node = tree.get(id);
              return node && isUserAlbum(node.album) ? [node.cloudPath] : [];
            }),
          ]),
        ),
        faceNames,
        autoTagThreshold,
      };

      const { results } = await applyBatch(batch, context);
      for (const result of results) {
        stream.write(`${JSON.stringify(result)}\n`);
        if (result.status === 'done') counts.done += 1;
        else if (result.status === 'failed') counts.failed += 1;
        else counts.skipped += 1;
      }

      const processed = start + batch.length;
      const elapsedSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      const rate = processed / Math.max(elapsedSeconds, 0.001);
      const remaining = (pending.length - processed) / Math.max(rate, 0.001);
      log(
        `${processed}/${pending.length} — ${counts.done} done, ${counts.failed} failed, ` +
          `${counts.skipped} skipped — ${rate.toFixed(1)}/s, ~${(remaining / 60).toFixed(0)} min left`,
      );
    }
  } finally {
    stream.end();
    reader.close();
  }

  log(`\nfinished: ${counts.done} done, ${counts.failed} failed, ${counts.skipped} skipped`);
  log(`progress log: ${progressPath}`);
  if (counts.failed > 0) log('re-run with "apply --retry-failed" to retry only the failures.');
}
