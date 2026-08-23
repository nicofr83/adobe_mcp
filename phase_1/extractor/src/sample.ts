import fs from 'node:fs';
import path from 'node:path';
import { buildFaceNames, FaceIndexReader } from './catalog/faceIndex.ts';
import { CatalogReader } from './catalog/reader.ts';
import { loadConfig, paths } from './config.ts';
import type { PlannedAsset } from './domain/types.ts';
import { exiftoolVersion } from './apply/files.ts';
import { applyOne, selectSample, type ApplyContext, type ApplyResult } from './apply/run.ts';
import { buildAlbumTree } from './plan/albumTree.ts';
import { isUserAlbum } from './plan/primaryAlbum.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

const DEFAULT_LIMIT = 50;

function readManifest(manifestPath: string): PlannedAsset[] {
  return fs
    .readFileSync(manifestPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as PlannedAsset);
}

export async function runSample(limit = DEFAULT_LIMIT, folderFilter?: string): Promise<void> {
  const config = loadConfig();
  const manifestPath = path.join(paths.manifestsDir(config), 'export.jsonl');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No manifest at ${manifestPath}. Run "npm run plan" first.`);
  }

  log(`exiftool ${await exiftoolVersion()}`);

  const planned = readManifest(manifestPath);
  const sample = selectSample(planned, limit, folderFilter);
  if (sample.assets.length === 0) throw new Error('No folder large enough to sample.');

  const formats = new Map<string, number>();
  for (const asset of sample.assets) {
    const ext = path.extname(asset.targetPath).toLowerCase();
    formats.set(ext, (formats.get(ext) ?? 0) + 1);
  }
  log(`\nsample folder: ${sample.folder}`);
  log(`assets: ${sample.assets.length} — ${[...formats].map(([e, n]) => `${n}${e}`).join(', ')}`);

  const reader = new CatalogReader(paths.snapshot(config));
  let results: ApplyResult[];
  try {
    const ids = new Set(sample.assets.map((a) => a.assetId));
    const docs = reader.readRawAssetDocs(ids);
    const tree = buildAlbumTree(reader.readAlbums());

    const faceIndex = new FaceIndexReader(paths.faceIndexSnapshot(config));
    let faceNames: Map<string, string>;
    try {
      faceNames = buildFaceNames(faceIndex.faceToPerson(), reader.readPeople());
    } finally {
      faceIndex.close();
    }
    log(`face index: ${faceNames.size} named faces`);

    const albumPaths = new Map<string, string[]>(
      sample.assets.map((asset) => [
        asset.assetId,
        asset.albumIds.flatMap((id) => {
          const node = tree.get(id);
          return node && isUserAlbum(node.album) ? [node.cloudPath] : [];
        }),
      ]),
    );

    const context: ApplyContext = {
      docs,
      albumPaths,
      faceNames,
      autoTagThreshold: Number(process.env['LR_AUTOTAG_THRESHOLD'] ?? 70),
    };

    log(`\napplying (clone + metadata), auto-tag threshold ${context.autoTagThreshold}…`);
    results = [];
    for (const asset of sample.assets) {
      const result = await applyOne(asset, context);
      results.push(result);
      if (result.status !== 'done') log(`  ${result.status}: ${asset.targetPath} ${result.error ?? ''}`);
    }
  } finally {
    reader.close();
  }

  const done = results.filter((r) => r.status === 'done');
  const embedded = done.filter((r) => r.embedded).length;
  log(
    `\ndone ${done.length}/${results.length} — ` +
      `${embedded} embedded, ${done.length - embedded} sidecar-only, ` +
      `${(done.reduce((s, r) => s + r.bytes, 0) / 1e6).toFixed(0)} MB`,
  );

  const failed = results.filter((r) => r.status === 'failed');
  if (failed.length > 0) {
    log(`\n${failed.length} failed:`);
    for (const f of failed.slice(0, 10)) log(`  ${f.targetPath}: ${f.error ?? ''}`);
  }

  fs.writeFileSync(
    path.join(paths.manifestsDir(config), 'sample-results.json'),
    `${JSON.stringify({ folder: sample.folder, results }, null, 2)}\n`,
  );
  log(`\nimport this folder into Lightroom Classic with File > Import, mode "Add":\n  ${sample.folder}`);
}
