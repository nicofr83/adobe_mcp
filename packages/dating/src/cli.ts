#!/usr/bin/env -S npx tsx
import path from 'node:path';
import Database from 'better-sqlite3';
import { readAnnotations } from './annotations.ts';
import { windowForAlbum } from './bracket.ts';
import { proposeForAlbum, type AlbumPhoto } from './propose.ts';
import { DATING_SCHEMA } from './schema.ts';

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
    const now = new Date().toISOString();
    let total = 0, unmatched = 0;

    for (const album of albums) {
      const window = windowForAlbum(documents, album.albumPath);
      const photos = index.prepare(
        `SELECT cloudAssetId AS id, coalesce(sequence, id) AS ordinal FROM photos
          WHERE albumPath = ? AND ${undated}
          ORDER BY path`,
      ).all(album.albumPath) as AlbumPhoto[];

      // A null window is not a reason to skip the album: a hand `dating`
      // annotation stands on its own, and proposeForAlbum emits exactly those.
      const proposals = proposeForAlbum(photos, window, annotations);
      const run = store.transaction(() => {
        for (const p of proposals) {
          write.run({ ...p, evidence: JSON.stringify(p.evidence), createdAt: now });
        }
      });
      run();
      total += proposals.length;
      if (window === null) {
        unmatched += album.n;
        const hand = proposals.length > 0 ? `, ${proposals.length} hand-dated` : '';
        process.stdout.write(`  ${album.albumPath}: no window (${album.n} photos${hand})\n`);
        continue;
      }
      process.stdout.write(`  ${album.albumPath}: ${proposals.length} proposed\n`);
    }
    process.stdout.write(`\n${total} proposals written, ${unmatched} photos with no window\n`);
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
