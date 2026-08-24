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
  log(`${all.length} photos, ${all.length - pending.length} already done, ${pending.length} to do`);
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
      const source = decodeSource(photo.path, originalsRoot, rawDecoded);
      if (source === null || !fs.existsSync(source)) {
        skipped += 1;
        continue;
      }
      const result = await helper.run(source, path.join(scratch, `${photo.sha256}.jpg`));
      if (result.ok) done += 1;
      else failed += 1;
      batch.push({ photo, result });

      if (batch.length >= 200) {
        write(batch);
        batch = [];
        const elapsed = Number(process.hrtime.bigint() - startedAt) / 1e9;
        const rate = (done + failed) / Math.max(elapsed, 0.001);
        const left = (pending.length - done - failed - skipped) / Math.max(rate, 0.001);
        log(`${done + failed}/${pending.length} — ${failed} failed, ${skipped} skipped — ` +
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
    const remaining = pending.length - done - failed - skipped;
    log(`\nhelper died — stopped early with ${remaining} photos left untouched`);
    log('re-run "build-content": it resumes from here, nothing above was lost');
    return;
  }

  log(`\nfinished: ${done} done, ${failed} failed, ${skipped} skipped`);
  log(`thumbnails in ${scratch} — stage B consumes them`);
}
