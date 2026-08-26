import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ClassicCatalog, findClassicCatalog } from '../catalog/classicReader.ts';
import { CloudCatalog } from '../catalog/cloudReader.ts';
import { buildFaceNames, FaceIndexReader } from '../catalog/faceIndex.ts';
import { snapshotCatalog } from '../catalog/snapshot.ts';
import { loadConfig, paths, type Config } from '../config.ts';
import type { ManifestEntry, PhotoRecord } from '../domain/types.ts';
import { ftsOcr, loadContent } from './content.ts';
import { loadDoubts, loadProposals } from './dating.ts';
import { buildAlbumIndex, toPhotoRecord } from './extract.ts';
import { SCHEMA } from './schema.ts';

const log = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

function readManifest(manifestPath: string): ManifestEntry[] {
  return fs
    .readFileSync(manifestPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as ManifestEntry)
    .filter((entry) => !entry.missingSource);
}

export async function buildIndex(config: Config = loadConfig()): Promise<void> {
  fs.mkdirSync(paths.workDir(config), { recursive: true });

  const manifest = readManifest(paths.manifest(config));
  log(`manifest: ${manifest.length} photos`);

  // Lightroom holds both files open in WAL mode; the online backup API is the only
  // way to read them consistently while it runs.
  log('snapshotting the cloud catalog and face index…');
  await snapshotCatalog(paths.cloudCatalog(config), paths.cloudSnapshot(config));
  await snapshotCatalog(paths.faceIndex(config), paths.faceSnapshot(config));

  const cloud = new CloudCatalog(paths.cloudSnapshot(config));
  let records: PhotoRecord[];
  let watermark = 0;
  try {
    watermark = cloud.watermark();
    const faceIndex = new FaceIndexReader(paths.faceSnapshot(config));
    let faceNames: Map<string, string>;
    try {
      faceNames = buildFaceNames(faceIndex.faceToPerson(), cloud.people());
    } finally {
      faceIndex.close();
    }
    log(`face index: ${faceNames.size} named faces`);

    const albumRows = cloud.albums();
    const byId = new Map(albumRows.map((a) => [a.id, a]));
    const cloudPath = (id: string): string | null => {
      const segments: string[] = [];
      const seen = new Set<string>();
      let cursor = byId.get(id);
      while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        segments.unshift(cursor.name);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      return segments.length > 0 ? segments.join('/') : null;
    };

    const albumPathsByAsset = new Map<string, string[]>();
    const captureMonths = new Map<string, { year: number; month: number }[]>();
    for (const entry of manifest) {
      const list: string[] = [];
      for (const albumId of entry.albumIds) {
        const p = cloudPath(albumId);
        if (p !== null) list.push(p);
      }
      albumPathsByAsset.set(entry.assetId, list);

      const year = Number(entry.captureDate?.slice(0, 4) ?? '0');
      const month = Number(entry.captureDate?.slice(5, 7) ?? '0');
      if (year > 1000 && month >= 1 && month <= 12) {
        for (const p of list) {
          const seen = captureMonths.get(p);
          if (seen) seen.push({ year, month });
          else captureMonths.set(p, [{ year, month }]);
        }
      }
    }

    const allAlbumPaths = [...new Set([...albumPathsByAsset.values()].flat())];
    const albums = buildAlbumIndex(allAlbumPaths, captureMonths);
    const confirmed = [...albums.values()].filter((a) => a.dateSource === 'folder-month').length;
    const assumed = [...albums.values()].filter((a) => a.dateSource === 'folder-month-assumed').length;
    const stillSequence = [...albums.values()].filter((a) => a.dateSource === 'folder-sequence').length;
    log(`albums: ${allAlbumPaths.length} — months confirmed ${confirmed}, assumed ${assumed}, left as sequences ${stillSequence}`);

    log('decoding asset documents…');
    const docs = cloud.assetDocs(new Set(manifest.map((e) => e.assetId)));
    records = manifest.flatMap((entry) => {
      const doc = docs.get(entry.assetId);
      return doc === undefined
        ? []
        : [toPhotoRecord(entry, doc, { faceNames, albumPaths: albumPathsByAsset, albums })];
    });
    log(`extracted ${records.length} photo records`);
  } finally {
    cloud.close();
  }

  // Classic holds whatever the user has changed since the import; it wins on conflict.
  const classicPath = findClassicCatalog(paths.classicRoot(config));
  const classic = new Map<string, { rating: number | null; keywords: readonly string[] }>();
  if (classicPath !== null) {
    try {
      await snapshotCatalog(classicPath, paths.classicSnapshot(config));
      const reader = new ClassicCatalog(paths.classicSnapshot(config));
      try {
        for (const [p, photo] of reader.photos()) {
          classic.set(p, { rating: photo.rating, keywords: photo.keywords });
        }
      } finally {
        reader.close();
      }
      log(`classic catalog: ${classic.size} photos`);
    } catch (error) {
      log(`classic catalog unreadable, continuing without it: ${String(error).slice(0, 120)}`);
    }
  } else {
    log('no classic catalog found, continuing without it');
  }

  fs.rmSync(config.indexPath, { force: true });
  fs.rmSync(`${config.indexPath}-wal`, { force: true });
  fs.rmSync(`${config.indexPath}-shm`, { force: true });
  const db = new Database(config.indexPath);
  try {
    db.exec(SCHEMA);
    writeAll(db, records, classic, watermark, paths.contentDb(config), paths.datingDb(config));
    log(`index written: ${config.indexPath}`);
  } finally {
    db.close();
  }
}

function writeAll(
  db: Database.Database,
  records: readonly PhotoRecord[],
  classic: ReadonlyMap<string, { rating: number | null; keywords: readonly string[] }>,
  watermark: number,
  contentPath: string,
  datingPath: string,
): void {
  const insertPhoto = db.prepare(`
    INSERT INTO photos(cloudAssetId, path, folder, albumPath, groupName, year, month, day,
      sequence, dateSource, captureDate, rating, flag, format, fileSize, sha256, width, height,
      aestheticsScore, cameraMake, cameraModel, lens, iso, aperture, shutter, focalLength,
      latitude, longitude, altitude, city, state, country, countryCode, sublocation,
      title, description, hasDevelop)
    VALUES (@cloudAssetId, @path, @folder, @albumPath, @groupName, @year, @month, @day,
      @sequence, @dateSource, @captureDate, @rating, @flag, @format, @fileSize, @sha256, @width, @height,
      @aestheticsScore, @cameraMake, @cameraModel, @lens, @iso, @aperture, @shutter, @focalLength,
      @latitude, @longitude, @altitude, @city, @state, @country, @countryCode, @sublocation,
      @title, @description, @hasDevelop)`);

  const insertPerson = db.prepare('INSERT OR IGNORE INTO people(name) VALUES (?)');
  const personId = db.prepare<[string], { id: number }>('SELECT id FROM people WHERE name = ?');
  const insertFace = db.prepare(
    'INSERT INTO photo_people(photoId, personId, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insertAlbum = db.prepare(
    `INSERT OR IGNORE INTO albums(path, setName, albumName, groupName, year, month, dateSource)
     VALUES (@path, @setName, @albumName, @groupName, @year, @month, @dateSource)`,
  );
  const albumId = db.prepare<[string], { id: number }>('SELECT id FROM albums WHERE path = ?');
  const linkAlbum = db.prepare('INSERT INTO photo_albums(photoId, albumId) VALUES (?, ?)');
  const insertTag = db.prepare('INSERT OR IGNORE INTO tags(name, kind) VALUES (?, ?)');
  const tagId = db.prepare<[string, string], { id: number }>(
    'SELECT id FROM tags WHERE name = ? AND kind = ?',
  );
  const linkTag = db.prepare(
    'INSERT INTO photo_tags(photoId, tagId, confidence) VALUES (?, ?, ?)',
  );
  const insertFts = db.prepare(
    `INSERT INTO photos_fts(rowid, path, groupName, albumPath, place, people, tags, caption, ocr)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertProposal = db.prepare(
    `INSERT INTO photo_proposals(photoId, date, dateSource, latitude, longitude,
                                 positionSource, evidence, spanHours, confidence)
     VALUES (@photoId, @date, @dateSource, @latitude, @longitude,
             @positionSource, @evidence, @spanHours, @confidence)`,
  );
  const insertDoubt = db.prepare(
    'INSERT INTO photo_doubts(photoId, albumPath, reason) VALUES (@photoId, @albumPath, @reason)',
  );

  // The content store (OCR text, dominant colour) is a separate, optional pass — a
  // fresh clone must still produce a working index before anyone has run it.
  const contentBySha = loadContent(contentPath);
  log(
    contentBySha === null
      ? 'no content store: no OCR text and no colour, title and description still indexed'
      : `content store loaded: OCR and colour available for ${contentBySha.size} photos`,
  );

  // Dating is an optional pass over an optional corpus, like content: a fresh
  // clone must produce a working index before anyone has transcribed a logbook.
  const proposals = loadProposals(datingPath);
  log(
    proposals === null
      ? 'no dating store: photos without a capture date stay undated'
      : `dating store loaded: ${proposals.size} proposals, keyed by cloudAssetId`,
  );
  const doubts = loadDoubts(datingPath);
  if (doubts !== null && doubts.size > 0) {
    log(`${doubts.size} photographs recorded as undated, with the reason why`);
  }

  const run = db.transaction((rows: readonly PhotoRecord[]) => {
    for (const record of rows) {
      const override = classic.get(record.path);
      const info = insertPhoto.run({
        ...record,
        // Classic wins on rating: it reflects what the user last did.
        rating: override?.rating ?? record.rating,
        hasDevelop: record.hasDevelop ? 1 : 0,
      });
      const id = Number(info.lastInsertRowid);

      // Joined on cloudAssetId, which the catalog assigns and nothing here
      // reassigns — photos.id is minted by this very INSERT and would be a
      // different number on the next build.
      const proposal = proposals?.get(record.cloudAssetId);
      if (proposal !== undefined) {
        insertProposal.run({
          photoId: id,
          date: proposal.date,
          dateSource: proposal.dateSource,
          latitude: proposal.latitude,
          longitude: proposal.longitude,
          positionSource: proposal.positionSource,
          evidence: JSON.stringify(proposal.evidence),
          spanHours: proposal.spanHours,
          confidence: proposal.confidence,
        });
      }

      // A photograph is in one table or the other, never both — the dating pass
      // reconciles that before it writes, so nothing here has to choose.
      const doubt = doubts?.get(record.cloudAssetId);
      if (doubt !== undefined) {
        insertDoubt.run({ photoId: id, albumPath: doubt.albumPath, reason: doubt.reason });
      }

      const names = new Set<string>();
      for (const face of record.faces) {
        insertPerson.run(face.name);
        const person = personId.get(face.name);
        if (person) insertFace.run(id, person.id, face.x, face.y, face.w, face.h);
        names.add(face.name);
      }

      for (const albumPath of record.albumPaths) {
        const leaf = albumPath.split('/').at(-1) ?? albumPath;
        const parent = albumPath.includes('/') ? albumPath.split('/').slice(0, -1).join('/') : null;
        insertAlbum.run({
          path: albumPath, setName: parent, albumName: leaf,
          groupName: record.albumPath === albumPath ? record.groupName : null,
          year: null, month: null, dateSource: 'unset',
        });
        const album = albumId.get(albumPath);
        if (album) linkAlbum.run(id, album.id);
      }

      const tagNames: string[] = [];
      // Classic keywords are merged in: anything the user added there is newer than
      // the cloud catalog and would otherwise be invisible to search.
      const userTags = new Set([
        ...record.userKeywords,
        ...(override?.keywords ?? []).filter((k) => !k.includes('|')),
      ]);
      for (const keyword of userTags) {
        insertTag.run(keyword, 'user');
        const tag = tagId.get(keyword, 'user');
        if (tag) linkTag.run(id, tag.id, null);
        tagNames.push(keyword);
      }
      for (const { name, confidence } of record.aiTags) {
        insertTag.run(name, 'ai');
        const tag = tagId.get(name, 'ai');
        if (tag) linkTag.run(id, tag.id, Math.round(confidence));
        tagNames.push(name);
      }

      const place = [record.city, record.state, record.country, record.sublocation]
        .filter((v): v is string => v !== null)
        .join(' ');
      // Two columns, because they answer different questions. `caption` describes
      // the photo — title and description from the cloud catalog, dominant colour
      // from the content store. `ocr` is the text printed inside the picture, and
      // nothing else: a search for words in the image must not match a colour name.
      const content =
        contentBySha === null || record.sha256 === null ? undefined : contentBySha.get(record.sha256);
      const caption = [record.title, record.description, content?.colorName].filter(Boolean).join(' ');
      const ocr = content === undefined ? '' : ftsOcr(content.text);
      insertFts.run(
        id,
        record.path,
        record.groupName ?? '',
        record.albumPaths.join(' '),
        place,
        [...names].join(' '),
        tagNames.join(' '),
        caption,
        ocr,
      );
    }
  });

  run(records);

  db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(
    'cloudWatermark',
    String(watermark),
  );
  db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(
    'photoCount',
    String(records.length),
  );

  // Album date fields are filled after the fact, from the photos each album holds.
  db.exec(`
    UPDATE albums SET
      year  = (SELECT p.year  FROM photos p JOIN photo_albums pa ON pa.photoId = p.id
                WHERE pa.albumId = albums.id AND p.year IS NOT NULL
                GROUP BY p.year ORDER BY count(*) DESC LIMIT 1),
      month = (SELECT p.month FROM photos p JOIN photo_albums pa ON pa.photoId = p.id
                WHERE pa.albumId = albums.id AND p.month IS NOT NULL
                GROUP BY p.month ORDER BY count(*) DESC LIMIT 1)
  `);
}

export function ensureIndex(config: Config = loadConfig()): Database.Database {
  if (!fs.existsSync(config.indexPath)) {
    throw new Error(
      `No index at ${config.indexPath}. Run "npm run build-index" in ${path.dirname(new URL(import.meta.url).pathname)}.`,
    );
  }
  return new Database(config.indexPath, { readonly: true, fileMustExist: true });
}
