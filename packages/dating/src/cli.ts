#!/usr/bin/env -S npx tsx
import path from 'node:path';
import Database from 'better-sqlite3';
import { readAnnotations } from './annotations.ts';
import { windowForAlbum } from './bracket.ts';
import { proposeForAlbum, type AlbumPhoto, type Proposal } from './propose.ts';
import { DATING_SCHEMA } from './schema.ts';
import { migrate, writeVerdicts } from './store.ts';
import { reconcile, unresolvedForAlbum, type Unresolved, type UnresolvedReason } from './unresolved.ts';

const TARGET = process.env['LR_TARGET'] ?? '/Volumes/OWC Envoy Ultra/Pictures/lightroom';
const REPO = process.env['LR_REPO'] ?? path.resolve(import.meta.dirname, '../../..');

/** The voyage. Both queries below use it, and they must agree. */
const FROM_YEAR = 1998;
const TO_YEAR = 2003;

function proposeDates(): void {
  const index = new Database(path.join(TARGET, 'work', 'mcp-index.db'), { readonly: true, fileMustExist: true });
  const documents = new Database(path.join(TARGET, 'work', 'documents.db'), { readonly: true, fileMustExist: true });
  const store = new Database(path.join(TARGET, 'work', 'dating.db'));
  store.exec(DATING_SCHEMA);
  migrate(store);
  const annotations = readAnnotations(path.join(REPO, 'data', 'annotations'));

  try {
    // Only photos with no real capture date. 1 000 of the 1 601 spanning
    // 1998-2002 are scans of film whose EXIF holds the date they were digitised.
    const undated = `
      year BETWEEN ${FROM_YEAR} AND ${TO_YEAR}
        AND (captureDate IS NULL OR captureDate NOT LIKE year || '%')`;
    const albums = index.prepare(
      `SELECT albumPath, COUNT(*) n FROM photos
        WHERE ${undated} AND albumPath IS NOT NULL
        GROUP BY albumPath ORDER BY albumPath`,
    ).all() as { albumPath: string; n: number }[];

    const now = new Date().toISOString();
    let total = 0;

    // Collected across every album before anything is written: a photo sits in
    // as many as four albums, and its verdict is the best one any of them
    // reached, not the one the walk happened to end on.
    const allProposals: Proposal[] = [];
    const allDoubts: Unresolved[] = [];

    for (const album of albums) {
      const bracket = windowForAlbum(documents, album.albumPath, annotations);
      const photos = index.prepare(
        `SELECT cloudAssetId AS id, coalesce(sequence, id) AS ordinal FROM photos
          WHERE albumPath = ? AND ${undated}
          ORDER BY path`,
      ).all(album.albumPath) as AlbumPhoto[];

      // A null window is not a reason to skip the album: a hand `dating`
      // annotation stands on its own, and proposeForAlbum emits exactly those.
      const proposals = proposeForAlbum(photos, bracket.window, annotations);
      allProposals.push(...proposals);
      allDoubts.push(...unresolvedForAlbum(
        album.albumPath, photos, proposals, bracket.reason, bracket.candidates,
      ));
      total += proposals.length;

      if (bracket.window === null) {
        const hand = proposals.length > 0 ? `, ${proposals.length} hand-dated` : '';
        process.stdout.write(
          `  ${album.albumPath}: ${bracket.reason} (${album.n} photos${hand})\n`,
        );
        continue;
      }
      process.stdout.write(`  ${album.albumPath}: ${proposals.length} proposed\n`);
    }

    const doubts = reconcile(allProposals, allDoubts);
    writeVerdicts(store, allProposals, doubts, now);

    const byReason = new Map<UnresolvedReason, number>();
    for (const d of doubts) byReason.set(d.reason, (byReason.get(d.reason) ?? 0) + 1);

    // The count that matters is what is still undated, which is `doubts` —
    // not the photos whose album failed to bracket. Those two diverge as soon
    // as a hand dating stands in for a window: 484 albums-worth of photographs
    // had no window and 30 of them ended the run without a date.
    const byHand = allProposals.filter((p) => p.confidence === 'manual').length;
    process.stdout.write(
      `\n${total} proposals written (${byHand} by hand), ${doubts.length} still undated\n`,
    );
    for (const [reason, n] of [...byReason].sort((a, b) => b[1] - a[1])) {
      process.stdout.write(`  ${reason}: ${n}\n`);
    }
  } finally {
    index.close(); documents.close(); store.close();
  }
}

const command = process.argv[2];
if (command === 'propose-dates') proposeDates();
else {
  process.stderr.write('usage: cli.ts propose-dates\n');
  process.exitCode = 1;
}
