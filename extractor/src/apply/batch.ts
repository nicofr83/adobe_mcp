import fs from 'node:fs';
import type { PlannedAsset } from '../domain/types.ts';
import {
  cloneFile, embedBatch, embedWithDetectedType, isFormatMismatch, usesSidecarOnly, writeSidecar,
} from './files.ts';
import { extractMetadata } from './metadata.ts';
import { buildXmp, toSidecar } from './xmp.ts';
import type { ApplyContext, ApplyResult } from './run.ts';

export interface BatchOutcome {
  readonly results: readonly ApplyResult[];
}

/**
 * Clones a batch, writes every sidecar, then embeds the whole batch in one
 * exiftool process.
 *
 * Splitting it this way is what makes a full run finish in a reasonable time:
 * cloning is an in-process syscall and embedding costs one process per batch
 * rather than one per file.
 */
export async function applyBatch(
  batch: readonly PlannedAsset[],
  context: ApplyContext,
): Promise<BatchOutcome> {
  const results = new Map<string, ApplyResult>();
  const toEmbed: { targetPath: string; sidecarPath: string; assetId: string }[] = [];

  for (const planned of batch) {
    const base = { assetId: planned.assetId, targetPath: planned.targetPath, embedded: false, bytes: 0 };

    if (planned.missingSource || planned.sourcePath === null) {
      results.set(planned.assetId, { ...base, status: 'skipped-missing' });
      continue;
    }

    const doc = context.docs.get(planned.assetId);
    if (doc === undefined) {
      results.set(planned.assetId, { ...base, status: 'failed', error: 'no catalog document' });
      continue;
    }

    try {
      cloneFile(planned.sourcePath, planned.targetPath);

      // Verify the clone before writing into it: a short copy that then gets
      // metadata embedded would look successful and be quietly corrupt.
      const sourceSize = fs.statSync(planned.sourcePath).size;
      const clonedSize = fs.statSync(planned.targetPath).size;
      if (sourceSize !== clonedSize) {
        results.set(planned.assetId, {
          ...base,
          status: 'failed',
          error: `clone size ${clonedSize} != source ${sourceSize}`,
        });
        continue;
      }

      const xmp = toSidecar(
        buildXmp(
          extractMetadata(doc, {
            albumPaths: context.albumPaths.get(planned.assetId) ?? [],
            faceNames: context.faceNames,
            autoTagThreshold: context.autoTagThreshold,
          }),
        ),
      );
      const sidecarPath = writeSidecar(planned.targetPath, xmp);

      if (usesSidecarOnly(planned.targetPath)) {
        results.set(planned.assetId, { ...base, status: 'done', bytes: clonedSize });
      } else {
        toEmbed.push({ targetPath: planned.targetPath, sidecarPath, assetId: planned.assetId });
        results.set(planned.assetId, { ...base, status: 'done', embedded: true, bytes: clonedSize });
      }
    } catch (error) {
      results.set(planned.assetId, {
        ...base,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const failures = await embedBatch(toEmbed);
  const failedPaths = new Map(failures.map((f) => [f.targetPath, f.message]));
  for (const item of toEmbed) {
    const message = failedPaths.get(item.targetPath);
    if (message === undefined) continue;

    const previous = results.get(item.assetId);
    if (!previous) continue;

    // A misnamed file is worth one more attempt: leaving it be would hand Lightroom
    // a photo with no rating, no keyword and no GPS while the run reported success.
    const retryError = isFormatMismatch(message)
      ? await embedWithDetectedType(item.targetPath, item.sidecarPath)
      : message;

    results.set(
      item.assetId,
      retryError === null ? previous : { ...previous, status: 'failed', error: retryError },
    );
  }

  return { results: batch.map((p) => results.get(p.assetId)).filter((r): r is ApplyResult => r !== undefined) };
}
