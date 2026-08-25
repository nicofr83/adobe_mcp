import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { putPage } from './store.ts';

export interface ManifestPage {
  readonly page: number;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly boxWidthPt: number;
  readonly boxHeightPt: number;
}

export interface PageManifest {
  readonly document: string;
  readonly source: string;
  readonly pages: readonly ManifestPage[];
}

/** Reads the JSON `tools/bin/pdfpages` writes beside the images. */
export function readPageManifest(manifestPath: string): PageManifest {
  const raw: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const m = raw as PageManifest;
  if (!Array.isArray(m.pages)) throw new Error(`no pages array in ${manifestPath}`);
  return m;
}

/**
 * One `pages` row per PDF page.
 *
 * The id is `<documentId>/pNNN`, zero-padded so lexical order matches page
 * order — ids end up in filenames, log lines and annotation targets, and a
 * sort that disagrees with the notebook is a lasting nuisance.
 */
export function ingestPages(
  db: Database.Database,
  documentId: string,
  manifestPath: string,
): number {
  const manifest = readPageManifest(manifestPath);
  const run = db.transaction((pages: readonly ManifestPage[]) => {
    for (const p of pages) {
      putPage(db, {
        id: `${documentId}/p${String(p.page).padStart(3, '0')}`,
        documentId,
        ordinal: p.page,
        imagePath: p.file,
        width: p.width,
        height: p.height,
        rotation: p.rotation,
      });
    }
  });
  run(manifest.pages);
  return manifest.pages.length;
}
