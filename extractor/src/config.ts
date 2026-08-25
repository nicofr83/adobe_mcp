import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Config {
  /** Bundle holding `Managed Catalog.mcat`. */
  readonly bundleDir: string;
  /** Directory holding `YYYY/YYYY-MM-DD/<file>`, wherever Local Storage points today. */
  readonly originalsRoot: string;
  /** Export root — `originals/`, `manifests/` and `work/` are created under it. */
  readonly targetRoot: string;
}

const DEFAULT_LIBRARY = path.join(os.homedir(), 'Pictures', 'Lightroom Library.lrlibrary');
const DEFAULT_TARGET = '/Volumes/OWC Envoy Ultra/Pictures/lightroom';

function findBundleDir(libraryRoot: string): string {
  const entries = fs.readdirSync(libraryRoot, { withFileTypes: true });
  const match = entries.find(
    (e) => e.isDirectory() && fs.existsSync(path.join(libraryRoot, e.name, 'Managed Catalog.mcat')),
  );
  if (!match) throw new Error(`No "Managed Catalog.mcat" found under ${libraryRoot}`);
  return path.join(libraryRoot, match.name);
}

/**
 * Local Storage can be moved from Lightroom's preferences, which is exactly what
 * happened here — the originals now live on the external volume while the catalog
 * stayed on the internal disk. Probing both places beats hardcoding either.
 */
function findOriginalsRoot(bundleDir: string, targetRoot: string): string {
  const catalogId = path.basename(bundleDir);
  const candidates = [
    path.join(targetRoot, 'cache', 'Lightroom CC', catalogId, 'originals'),
    path.join(bundleDir, 'originals'),
  ];
  const populated = candidates.find(
    (dir) => fs.existsSync(dir) && fs.readdirSync(dir).some((e) => /^\d{4}$/.test(e)),
  );
  if (!populated) {
    throw new Error(`No originals directory with year folders in:\n  ${candidates.join('\n  ')}`);
  }
  return populated;
}

export function loadConfig(): Config {
  const libraryRoot = process.env['LR_LIBRARY'] ?? DEFAULT_LIBRARY;
  const targetRoot = process.env['LR_TARGET'] ?? DEFAULT_TARGET;
  const bundleDir = process.env['LR_BUNDLE'] ?? findBundleDir(libraryRoot);
  const originalsRoot = process.env['LR_ORIGINALS'] ?? findOriginalsRoot(bundleDir, targetRoot);
  return { bundleDir, originalsRoot, targetRoot };
}

export const paths = {
  catalogFile: (c: Config): string => path.join(c.bundleDir, 'Managed Catalog.mcat'),
  faceIndexFile: (c: Config): string => path.join(c.bundleDir, 'Managed Catalog.wfindex'),
  faceIndexSnapshot: (c: Config): string =>
    path.join(c.targetRoot, 'work', 'faceindex-snapshot.wfindex'),
  workDir: (c: Config): string => path.join(c.targetRoot, 'work'),
  snapshot: (c: Config): string => path.join(c.targetRoot, 'work', 'catalog-snapshot.mcat'),
  manifestsDir: (c: Config): string => path.join(c.targetRoot, 'manifests'),
  exportRoot: (c: Config): string => path.join(c.targetRoot, 'originals'),
};
