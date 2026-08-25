import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { loadConfig, paths } from '../config.ts';
import { ContentPass, colorName, type PassResult } from './pass.ts';
import { decodeSource } from './source.ts';
import { knownShas, openContentStore, putOcr, putVisual } from './store.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

const plural = (n: number, word: string): string => (n === 1 ? word : `${word}s`);

export interface PendingPhoto {
  readonly sha256: string;
  readonly path: string;
}

/**
 * The work list.
 *
 * Deduplicating by `sha256` is not an optimisation: two copies of one file have
 * identical content, so computing both would write the same row twice and waste
 * a decode. The store is keyed by content for exactly this reason.
 */
export function selectPending(
  all: readonly PendingPhoto[],
  known: ReadonlySet<string>,
): PendingPhoto[] {
  const seen = new Set<string>(known);
  const out: PendingPhoto[] = [];
  for (const photo of all) {
    if (photo.sha256.length === 0 || seen.has(photo.sha256)) continue;
    seen.add(photo.sha256);
    out.push(photo);
  }
  return out;
}

export async function runBuildContent(options: { readonly force: boolean }): Promise<void> {
  const config = loadConfig();
  const binary = path.join(fileURLToPath(new URL('../../tools/bin/contentpass', import.meta.url)));
  if (!fs.existsSync(binary)) {
    throw new Error(`No helper at ${binary}. Run "tools/build.sh" first.`);
  }
  if (!fs.existsSync(config.indexPath)) {
    throw new Error(`No index at ${config.indexPath}. Run "npm run build-index" first.`);
  }

  const index = new Database(config.indexPath, { readonly: true, fileMustExist: true });
  const all = index
    .prepare('SELECT sha256, path FROM photos WHERE sha256 IS NOT NULL ORDER BY id')
    .all() as PendingPhoto[];
  index.close();

  const store = openContentStore(paths.contentDb(config));
  const known = options.force ? new Set<string>() : knownShas(store, 'visual');
  const pending = selectPending(all, known);
  log(`${all.length} ${plural(all.length, 'photo')}, ${all.length - pending.length} already done, ${pending.length} to do`);
  if (pending.length === 0) {
    store.close();
    return;
  }

  const originalsRoot = path.join(config.targetRoot, 'originals');
  const rawDecoded = paths.rawDecoded(config);
  const scratch = paths.thumbScratch(config);
  fs.mkdirSync(scratch, { recursive: true });

  const helper = new ContentPass(binary);
  const startedAt = process.hrtime.bigint();
  let done = 0;
  let failed = 0;
  let skipped = 0;
  let unreachable = 0;
  let thumbFailures = 0;
  let diedEarly = false;

  const write = store.transaction((batch: { photo: PendingPhoto; result: PassResult }[]) => {
    for (const { photo, result } of batch) {
      if (!result.ok) continue;
      putOcr(store, {
        sha256: photo.sha256, text: result.ocr, lang: result.lang, blocks: result.blocks,
      });
      putVisual(store, {
        sha256: photo.sha256, dhash: result.dhash,
        r: result.r, g: result.g, b: result.b,
        colorName: colorName(result.r, result.g, result.b),
      });
    }
  });

  try {
    let batch: { photo: PendingPhoto; result: PassResult }[] = [];
    for (const photo of pending) {
      const resolved = decodeSource(photo.path, originalsRoot, rawDecoded);
      if (resolved.kind === 'video') {
        skipped += 1;
        continue;
      }
      if (resolved.kind === 'outside' || !fs.existsSync(resolved.path)) {
        // Not the by-design video skip: a photo the index lists that this pass
        // cannot reach. Counting it in the same tally would hide a broken export
        // root or a missing file behind "skipped", which reads as intentional.
        unreachable += 1;
        if (unreachable <= 10) log(`  unreachable: ${photo.path}`);
        continue;
      }
      const result = await helper.run(resolved.path, path.join(scratch, `${photo.sha256}.jpg`));
      if (result.ok) {
        done += 1;
        if (result.thumbError !== undefined) thumbFailures += 1;
      } else failed += 1;
      batch.push({ photo, result });

      if (batch.length >= 200) {
        write(batch);
        batch = [];
        const elapsed = Number(process.hrtime.bigint() - startedAt) / 1e9;
        const rate = (done + failed) / Math.max(elapsed, 0.001);
        const seen = done + failed + skipped + unreachable;
        const left = (pending.length - seen) / Math.max(rate, 0.001);
        log(`${seen}/${pending.length} — ${failed} failed, ${skipped} skipped — ` +
            `${rate.toFixed(1)}/s, ~${(left / 60).toFixed(0)} min left`);
      }

      // A dead helper answers every further run() instantly with a failure —
      // it would not hang, it would race through the rest of the library
      // recording a meaningless failure per photo and end on a "finished" line
      // that looks like a completed pass. Stop instead: the pass is resumable,
      // so nothing here is lost, only deferred to the next run.
      if (!helper.alive) {
        diedEarly = true;
        break;
      }
    }
    if (batch.length > 0) write(batch);
  } finally {
    helper.close();
    store.close();
  }

  if (diedEarly) {
    // Only `done` wrote rows. A failed photo left nothing behind and is as
    // untouched as one never reached, so subtracting it here would under-report
    // the work remaining — inside the very message whose job is to be honest
    // about it.
    const remaining = pending.length - done;
    log(`\nhelper died — stopped early with ${remaining} photos left to do`);
    log('re-run "build-content": it resumes from here, nothing above was lost');
    // Non-zero: a caller that cannot see this text — a script, a cron entry —
    // would otherwise record a partial pass as a success.
    process.exitCode = 1;
    return;
  }

  log(`\nfinished: ${done} done, ${failed} failed, ${skipped} skipped`);
  if (thumbFailures > 0) {
    // The stage-A signals for these photos are stored; only the thumbnails are
    // missing, and stage B is what needs them. Their rows exist, so a plain
    // re-run skips them — only --force can produce the missing thumbnails.
    log(`${thumbFailures} ${plural(thumbFailures, 'thumbnail')} could not be written — ` +
        'the OCR and hashes were still stored; only --force will produce them');
  }
  // A photo that failed to decode and one this pass could never open are the
  // same problem to a caller: nothing was stored, and the next run will hit it
  // again. Both exit non-zero, for the reason the early-stop exit exists — a
  // script cannot read these lines, and silence reads as success.
  if (unreachable > 0) {
    log(`${unreachable} ${plural(unreachable, 'photo')} unreachable — ` +
        'listed in the index, but this pass could not open the file');
  }
  if (unreachable > 0 || failed > 0) process.exitCode = 1;

  if (thumbFailures < done) log(`thumbnails in ${scratch} — stage B consumes them`);
}
