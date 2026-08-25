import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildFaceNames, FaceIndexReader } from './catalog/faceIndex.ts';
import { CatalogReader } from './catalog/reader.ts';
import { snapshotCatalog } from './catalog/snapshot.ts';
import { loadConfig, paths } from './config.ts';
import type { PlannedAsset } from './domain/types.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

/**
 * Finds the Lightroom Classic catalog under the export root. Classic buries the
 * `.lrcat` inside a bundle directory whose name it derives from what the user typed,
 * so the path cannot be assumed — it is searched for.
 */
function findClassicCatalog(targetRoot: string): string | null {
  const catalogDir = path.join(targetRoot, 'catalog');
  if (!fs.existsSync(catalogDir)) return null;
  const stack = [catalogDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) break;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.lrcat')) return full;
    }
  }
  return null;
}

interface Check {
  readonly label: string;
  readonly expected: number;
  readonly found: number;
  /** Photos that legitimately cannot reach Classic, subtracted before judging. */
  readonly note?: string;
}

const verdict = (c: Check): string => {
  const delta = c.found - c.expected;
  const mark = delta === 0 ? 'OK  ' : delta > 0 ? 'MORE' : 'LESS';
  return `  ${mark} ${c.label.padEnd(34)} expected ${String(c.expected).padStart(6)}  found ${String(c.found).padStart(6)}${c.note ? `  (${c.note})` : ''}`;
};

export async function runVerify(): Promise<void> {
  const config = loadConfig();
  const manifestsDir = paths.manifestsDir(config);

  const planned: PlannedAsset[] = fs
    .readFileSync(path.join(manifestsDir, 'export.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as PlannedAsset);

  const progress = new Map<string, { status: string }>();
  const progressPath = path.join(manifestsDir, 'progress.jsonl');
  if (fs.existsSync(progressPath)) {
    for (const line of fs.readFileSync(progressPath, 'utf8').split('\n')) {
      if (line.length === 0) continue;
      const row = JSON.parse(line) as { assetId: string; status: string };
      progress.set(row.assetId, row);
    }
  }
  const exported = planned.filter((p) => progress.get(p.assetId)?.status === 'done');
  log(`manifest: ${planned.length} planned, ${exported.length} exported`);

  const catalogPath = findClassicCatalog(config.targetRoot);
  if (catalogPath === null) throw new Error('No .lrcat found under the export root.');
  log(`classic catalog: ${catalogPath}`);

  // Classic holds the catalog open; the online backup API gives a consistent read.
  const snapshot = path.join(paths.workDir(config), 'classic-snapshot.lrcat');
  await snapshotCatalog(catalogPath, snapshot);
  const lr = new Database(snapshot, { readonly: true });

  try {
    const scalar = (sql: string): number => {
      try {
        return (lr.prepare<[], { c: number }>(sql).get()?.c ?? 0);
      } catch {
        return -1;
      }
    };

    const exportRoot = paths.exportRoot(config);
    const fromExport = lr
      .prepare<[], { root: string; n: number }>(
        `SELECT r.absolutePath AS root, count(i.id_local) AS n
           FROM AgLibraryRootFolder r
           JOIN AgLibraryFolder f ON f.rootFolder = r.id_local
           JOIN AgLibraryFile fi ON fi.folder = f.id_local
           JOIN Adobe_images i ON i.rootFile = fi.id_local
          GROUP BY r.absolutePath`,
      )
      .all();

    log('\n## Where the imported photos come from');
    let inScope = 0;
    for (const row of fromExport) {
      const ours = row.root.startsWith(exportRoot);
      if (ours) inScope += row.n;
      log(`  ${ours ? 'export ' : 'ELSEWHERE'} ${String(row.n).padStart(6)}  ${row.root}`);
    }

    const checks: Check[] = [
      { label: 'photos in catalog', expected: exported.length, found: inScope },
      {
        label: 'folders',
        expected: new Set(exported.map((p) => path.dirname(p.targetPath))).size,
        found: scalar(
          `SELECT count(DISTINCT f.id_local) c FROM AgLibraryFolder f
             JOIN AgLibraryFile fi ON fi.folder = f.id_local`,
        ),
      },
      {
        label: 'photos rated above zero',
        expected: exported.filter((p) => p.hasRating).length,
        found: scalar('SELECT count(*) c FROM Adobe_images WHERE rating > 0'),
      },
      {
        label: 'photos with GPS',
        expected: exported.filter((p) => p.hasGps).length,
        found: scalar('SELECT count(*) c FROM AgHarvestedExifMetadata WHERE hasGPS = 1'),
      },
      {
        label: 'photos with a named face',
        expected: exported.filter((p) => p.hasNamedFaces).length,
        found: scalar(
          `SELECT count(DISTINCT image) c FROM AgLibraryFace`,
        ),
      },
    ];

    log('\n## Did the metadata arrive');
    for (const check of checks) log(verdict(check));

    log('\n## Keyword hierarchies');
    const roots = lr
      .prepare<[], { name: string; n: number }>(
        `SELECT p.lc_name AS name, count(*) AS n
           FROM AgLibraryKeyword k JOIN AgLibraryKeyword p ON p.id_local = k.parent
          GROUP BY p.lc_name ORDER BY n DESC LIMIT 12`,
      )
      .all();
    for (const row of roots) log(`  ${String(row.n).padStart(5)} children under "${row.name}"`);

    const tagged = (parent: string): number =>
      scalar(
        `SELECT count(DISTINCT ki.image) c
           FROM AgLibraryKeywordImage ki
           JOIN AgLibraryKeyword k ON k.id_local = ki.tag
           JOIN AgLibraryKeyword p ON p.id_local = k.parent
          WHERE p.lc_name = '${parent}'`,
      );
    log('\n## Photos reachable by hierarchy');
    for (const parent of ['albums', 'people', 'ai']) {
      log(`  ${String(tagged(parent)).padStart(6)} photos under "${parent}|"`);
    }

    log('\n## What the cloud catalog holds that Classic does not');
    const reader = new CatalogReader(paths.snapshot(config));
    try {
      const faceIndex = new FaceIndexReader(paths.faceIndexSnapshot(config));
      let namedFaces = 0;
      try {
        namedFaces = buildFaceNames(faceIndex.faceToPerson(), reader.readPeople()).size;
      } finally {
        faceIndex.close();
      }
      const ids = new Set(exported.map((p) => p.assetId));
      const docs = reader.readRawAssetDocs(ids);
      let aesthetics = 0;
      let allTags = 0;
      let tagsAbove70 = 0;
      for (const doc of docs.values()) {
        const record = doc as { aesthetics?: unknown; autoTags?: { tags?: Record<string, number> } };
        if (record.aesthetics !== undefined) aesthetics += 1;
        const tags = record.autoTags?.tags;
        if (tags) {
          for (const confidence of Object.values(tags)) {
            allTags += 1;
            if (confidence >= 70) tagsAbove70 += 1;
          }
        }
      }
      log(`  aesthetics scores        ${aesthetics} photos — not exported, only in the cloud catalog`);
      log(`  auto-tags total          ${allTags}, of which ${tagsAbove70} passed the 70 floor into Classic`);
      log(`  named faces              ${namedFaces} (needs the wfindex join)`);
    } finally {
      reader.close();
    }
  } finally {
    lr.close();
  }
}
