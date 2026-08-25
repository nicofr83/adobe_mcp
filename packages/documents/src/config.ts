import path from 'node:path';

export interface Config {
  /** Repository root, which holds docs/ and data/. */
  readonly repoRoot: string;
  /** Phase 1's export root, holding work/. */
  readonly targetRoot: string;
}

const DEFAULT_TARGET = '/Volumes/OWC Envoy Ultra/Pictures/lightroom';

export function loadConfig(): Config {
  return {
    repoRoot: process.env['LR_REPO'] ?? path.resolve(import.meta.dirname, '../../..'),
    targetRoot: process.env['LR_TARGET'] ?? DEFAULT_TARGET,
  };
}

export const paths = {
  /** Derived and rebuildable, like every other db under work/. */
  documentsDb: (c: Config): string => path.join(c.targetRoot, 'work', 'documents.db'),
  /** One image per PDF page. Gitignored, rebuilt by tools/bin/pdfpages. */
  pageImages: (c: Config): string => path.join(c.repoRoot, 'docs', 'pages'),
  /** The scanned PDFs. Read-only to this package. */
  scans: (c: Config): string => path.join(c.repoRoot, 'docs'),
  /** Hand-authored facts. The one directory whose loss cannot be repaired. */
  annotations: (c: Config): string => path.join(c.repoRoot, 'data', 'annotations'),
};
