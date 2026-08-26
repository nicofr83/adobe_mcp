import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Config {
  /** Phase 1's export root, holding `originals/`, `manifests/`, `catalog/`, `work/`. */
  readonly targetRoot: string;
  /** Bundle holding `Managed Catalog.mcat` and `Managed Catalog.wfindex`. */
  readonly bundleDir: string;
  /** Where the derived index is written. */
  readonly indexPath: string;
}

const DEFAULT_TARGET = '/Volumes/OWC Envoy Ultra/Pictures/lightroom';
const DEFAULT_LIBRARY = path.join(os.homedir(), 'Pictures', 'Lightroom Library.lrlibrary');

function findBundleDir(libraryRoot: string): string | null {
  if (!fs.existsSync(libraryRoot)) return null;
  for (const entry of fs.readdirSync(libraryRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(libraryRoot, entry.name);
    if (fs.existsSync(path.join(candidate, 'Managed Catalog.mcat'))) return candidate;
  }
  return null;
}

export function loadConfig(): Config {
  const targetRoot = process.env['LR_TARGET'] ?? DEFAULT_TARGET;
  const bundleDir = process.env['LR_BUNDLE'] ?? findBundleDir(process.env['LR_LIBRARY'] ?? DEFAULT_LIBRARY) ?? '';
  const indexPath = process.env['LR_INDEX'] ?? path.join(targetRoot, 'work', 'mcp-index.db');
  return { targetRoot, bundleDir, indexPath };
}

export const paths = {
  manifest: (c: Config): string => path.join(c.targetRoot, 'manifests', 'export.jsonl'),
  albumsJson: (c: Config): string => path.join(c.targetRoot, 'manifests', 'albums.json'),
  cloudCatalog: (c: Config): string => path.join(c.bundleDir, 'Managed Catalog.mcat'),
  faceIndex: (c: Config): string => path.join(c.bundleDir, 'Managed Catalog.wfindex'),
  classicRoot: (c: Config): string => path.join(c.targetRoot, 'catalog'),
  workDir: (c: Config): string => path.join(c.targetRoot, 'work'),
  cloudSnapshot: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-cloud.mcat'),
  faceSnapshot: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-faces.wfindex'),
  classicSnapshot: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-classic.lrcat'),
  previewCache: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-previews'),
  contentDb: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-content.db'),
  /** Proposals, never facts. Read-only to this package, written by packages/dating. */
  datingDb: (c: Config): string => path.join(c.targetRoot, 'work', 'dating.db'),
  rawDecoded: (c: Config): string => path.join(c.targetRoot, 'work', 'raw-decoded'),
  thumbScratch: (c: Config): string => path.join(c.targetRoot, 'work', 'content-thumbs'),
};
