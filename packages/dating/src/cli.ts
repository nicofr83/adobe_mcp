#!/usr/bin/env -S npx tsx
import path from 'node:path';
import Database from 'better-sqlite3';
import { readAnnotations } from './annotations.ts';
import { windowForAlbum } from './bracket.ts';
import { proposeForAlbum, type AlbumPhoto, type Proposal } from './propose.ts';
import { DATING_SCHEMA } from './schema.ts';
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

    const write = store.prepare(
      `INSERT INTO proposals(photoId, date, dateSource, latitude, longitude,
                             positionSource, evidence, spanHours, confidence, createdAt)
       VALUES (@photoId, @date, @dateSource, @latitude, @longitude,
               @positionSource, @evidence, @spanHours, @confidence, @createdAt)
       ON CONFLICT(photoId) DO UPDATE SET
         date = excluded.date, dateSource = excluded.dateSource,
         latitude = excluded.latitude, longitude = excluded.longitude,
         positionSource = excluded.positionSource, evidence = excluded.evidence,
         spanHours = excluded.spanHours, confidence = excluded.confidence`,
    );
    // The two stores must never hold the same photo. A run that gains a
    // proposal drops its doubt, and a run that loses one drops the proposal —
    // otherwise a tightened rule leaves last week's answer standing beside the
    // reason it no longer holds.
    const clearDoubt = store.prepare('DELETE FROM unresolved WHERE photoId = ?');
    const clearProposal = store.prepare('DELETE FROM proposals WHERE photoId = ?');
    const writeUnresolved = store.prepare(
      `INSERT INTO unresolved(photoId, albumPath, reason, createdAt)
       VALUES (@photoId, @albumPath, @reason, @createdAt)
       ON CONFLICT(photoId) DO UPDATE SET
         albumPath = excluded.albumPath, reason = excluded.reason`,
    );
    const now = new Date().toISOString();
    let total = 0, unmatched = 0;

    // Collected across every album before anything is written: a photo sits in
    // as many as four albums, and its verdict is the best one any of them
    // reached, not the one the walk happened to end on.
    const allProposals: Proposal[] = [];
    const allDoubts: Unresolved[] = [];

    for (const album of albums) {
      const bracket = windowForAlbum(documents, album.albumPath);
      const photos = index.prepare(
        `SELECT cloudAssetId AS id, coalesce(sequence, id) AS ordinal FROM photos
          WHERE albumPath = ? AND ${undated}
          ORDER BY path`,
      ).all(album.albumPath) as AlbumPhoto[];

      // A null window is not a reason to skip the album: a hand `dating`
      // annotation stands on its own, and proposeForAlbum emits exactly those.
      const proposals = proposeForAlbum(photos, bracket.window, annotations);
      allProposals.push(...proposals);
      allDoubts.push(...unresolvedForAlbum(album.albumPath, photos, proposals, bracket.reason));
      total += proposals.length;

      if (bracket.window === null) {
        unmatched += album.n;
        const hand = proposals.length > 0 ? `, ${proposals.length} hand-dated` : '';
        process.stdout.write(
          `  ${album.albumPath}: ${bracket.reason} (${album.n} photos${hand})\n`,
        );
        continue;
      }
      process.stdout.write(`  ${album.albumPath}: ${proposals.length} proposed\n`);
    }

    const doubts = reconcile(allProposals, allDoubts);
    const run = store.transaction(() => {
      for (const p of allProposals) {
        write.run({ ...p, evidence: JSON.stringify(p.evidence), createdAt: now });
        clearDoubt.run(p.photoId);
      }
      for (const d of doubts) {
        clearProposal.run(d.photoId);
        writeUnresolved.run({ ...d, createdAt: now });
      }
    });
    run();

    const byReason = new Map<UnresolvedReason, number>();
    for (const d of doubts) byReason.set(d.reason, (byReason.get(d.reason) ?? 0) + 1);

    process.stdout.write(`\n${total} proposals written, ${unmatched} photos with no window\n`);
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
