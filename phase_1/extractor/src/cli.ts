import fs from 'node:fs';
import path from 'node:path';
import { buildFaceNames, FaceIndexReader } from './catalog/faceIndex.ts';
import { CatalogReader } from './catalog/reader.ts';
import { snapshotCatalog } from './catalog/snapshot.ts';
import { loadConfig, paths } from './config.ts';
import { buildPlan } from './plan/buildPlan.ts';
import { renderReport } from './plan/report.ts';
import { runApplyAll } from './applyAll.ts';
import { runSample } from './sample.ts';
import { runVerify } from './verify.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

async function plan(): Promise<void> {
  const config = loadConfig();
  log(`bundle     ${config.bundleDir}`);
  log(`originals  ${config.originalsRoot}`);
  log(`target     ${config.targetRoot}`);

  const snapshot = paths.snapshot(config);
  const faceSnapshot = paths.faceIndexSnapshot(config);
  log('\nsnapshotting catalog and face index (online backup, safe while Lightroom runs)…');
  await snapshotCatalog(paths.catalogFile(config), snapshot);
  log(`  catalog    ${(fs.statSync(snapshot).size / 1e6).toFixed(0)} MB`);
  await snapshotCatalog(paths.faceIndexFile(config), faceSnapshot);
  log(`  face index ${(fs.statSync(faceSnapshot).size / 1e6).toFixed(0)} MB`);

  const reader = new CatalogReader(snapshot);
  try {
    const albums = reader.readAlbums();

    const faceIndex = new FaceIndexReader(faceSnapshot);
    let faceNames: Map<string, string>;
    try {
      faceNames = buildFaceNames(faceIndex.faceToPerson(), reader.readPeople());
    } finally {
      faceIndex.close();
    }

    const assets = reader.readAssets(new Set(faceNames.keys()));
    const memberships = reader.readMemberships();
    const people = reader.readPeople();
    const watermark = reader.watermark();
    log(
      `\nread ${assets.length} assets, ${albums.length} albums, ` +
        `${memberships.length} memberships, ${people.length} face clusters, ` +
        `${faceNames.size} named faces`,
    );

    const exportRoot = paths.exportRoot(config);
    const { planned, tree } = buildPlan({
      albums,
      assets,
      memberships,
      originalsRoot: config.originalsRoot,
      exportRoot,
    });

    const manifestsDir = paths.manifestsDir(config);
    fs.mkdirSync(manifestsDir, { recursive: true });

    const jsonl = planned.map((p) => JSON.stringify({ ...p, status: 'pending' })).join('\n');
    fs.writeFileSync(path.join(manifestsDir, 'export.jsonl'), `${jsonl}\n`);

    fs.writeFileSync(
      path.join(manifestsDir, 'albums.json'),
      `${JSON.stringify(
        {
          watermark,
          albums: [...tree.values()].map((n) => ({
            id: n.album.id,
            subtype: n.album.subtype,
            name: n.album.name,
            parentId: n.album.parentId,
            cloudPath: n.cloudPath,
            segments: n.segments,
          })),
          memberships,
        },
        null,
        2,
      )}\n`,
    );

    fs.writeFileSync(
      path.join(manifestsDir, 'people.json'),
      `${JSON.stringify(people.filter((p) => p.name !== null), null, 2)}\n`,
    );

    const report = renderReport({
      planned,
      tree,
      people,
      watermark,
      originalsRoot: config.originalsRoot,
      exportRoot,
      generatedAt: new Date().toISOString(),
      rawMemberships: memberships.length,
    });
    fs.writeFileSync(path.join(manifestsDir, 'report.md'), report);

    log(`\nwrote manifests to ${manifestsDir}`);
    log(`  export.jsonl  ${planned.length} lines`);
    log(`  albums.json   ${tree.size} albums, ${memberships.length} memberships`);
    log(`  people.json   ${people.filter((p) => p.name !== null).length} named`);
    log('  report.md');
  } finally {
    reader.close();
  }
}

const command = process.argv[2];
switch (command) {
  case 'plan':
    await plan();
    break;
  case 'apply':
    await runApplyAll({ retryFailed: process.argv.includes('--retry-failed') });
    break;
  case 'verify':
    await runVerify();
    break;
  case 'sample':
    await runSample(
      process.argv[3] === undefined ? undefined : Number(process.argv[3]),
      process.argv[4],
    );
    break;
  default:
    process.stderr.write(
      'usage: tsx src/cli.ts plan | sample [limit] [folder] | apply [--retry-failed] | verify\n',
    );
    process.exit(2);
}
