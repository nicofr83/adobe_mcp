import path from 'node:path';
import { num, ratio, rec, str, type Doc } from '../catalog/cloudReader.ts';
import {
  groupFromAlbumPath, parseAlbumName, resolveMonth,
  type CaptureYearMonth, type ParsedAlbumName,
} from '../domain/folderName.ts';
import type { FaceBox, ManifestEntry, PhotoRecord } from '../domain/types.ts';

/** Lightroom keys ratings and reviews by user id; a personal library has exactly one. */
function firstUserValue(container: unknown): Doc | null {
  const map = rec(container);
  if (!map) return null;
  for (const value of Object.values(map)) {
    const entry = rec(value);
    if (entry) return entry;
  }
  return null;
}

function faces(doc: Doc, faceNames: ReadonlyMap<string, string>): FaceBox[] {
  const regions = rec(rec(rec(doc['xmp'])?.['mwg-rs'])?.['Regions']);
  const list = rec(regions?.['RegionList']);
  if (!list) return [];
  const out: FaceBox[] = [];
  for (const [faceId, value] of Object.entries(list)) {
    // Keyed by face id, and the face-to-person mapping lives in a separate file.
    const name = faceNames.get(faceId);
    if (name === undefined) continue;
    const area = rec(rec(value)?.['Area']);
    const x = num(area?.['x']);
    const y = num(area?.['y']);
    const w = num(area?.['w']);
    const h = num(area?.['h']);
    if (x === null || y === null || w === null || h === null) continue;
    out.push({ name, x, y, w, h });
  }
  return out;
}

const shutterText = (exposure: unknown): string | null => {
  const seconds = ratio(exposure);
  if (seconds === null) return null;
  return seconds >= 1 ? `${seconds.toFixed(1)}s` : `1/${Math.round(1 / seconds)}`;
};

export interface ExtractContext {
  readonly faceNames: ReadonlyMap<string, string>;
  /** Album cloud paths per asset id. */
  readonly albumPaths: ReadonlyMap<string, readonly string[]>;
  /** Parsed album metadata per album path, months already resolved. */
  readonly albums: ReadonlyMap<string, ParsedAlbumName>;
}

/**
 * Flattens one cloud asset document plus its manifest line into an index row.
 *
 * The date is taken from the folder name when it has one, because a folder called
 * `2015-12-30 zoo` states the day of the outing more usefully than a capture
 * timestamp that may be wrong on a scanned photo — and 830 assets have no capture
 * date at all.
 */
export function toPhotoRecord(
  entry: ManifestEntry,
  doc: Doc,
  context: ExtractContext,
): PhotoRecord {
  const xmp = rec(doc['xmp']);
  const exif = rec(xmp?.['exif']);
  const location = rec(doc['location']);
  const dc = rec(xmp?.['dc']);
  const importSource = rec(doc['importSource']);

  const albumPath = entry.primaryAlbumPath;
  const parsed = albumPath === null
    ? { year: null, month: null, day: null, sequence: null, group: null, dateSource: 'none' as const }
    : (context.albums.get(albumPath) ?? parseAlbumName(albumPath.split('/').at(-1) ?? ''));

  const captureYear = entry.captureDate?.slice(0, 4);
  const captureMonth = entry.captureDate?.slice(5, 7);
  const captureDay = entry.captureDate?.slice(8, 10);
  const hasRealCapture = captureYear !== undefined && captureYear !== '0000';

  const year = parsed.year ?? (hasRealCapture ? Number(captureYear) : null);
  const month = parsed.month ?? (hasRealCapture ? Number(captureMonth) : null);
  const day = parsed.day ?? (hasRealCapture ? Number(captureDay) : null);
  const dateSource = parsed.dateSource !== 'none'
    ? parsed.dateSource
    : hasRealCapture ? 'capture-date' : 'none';

  const subject = rec(dc?.['subject']);
  const userKeywords = subject
    ? Object.entries(subject).filter(([, on]) => on !== false).map(([k]) => k).sort()
    : [];

  const rawTags = rec(rec(doc['autoTags'])?.['tags']);
  const aiTags = rawTags
    ? Object.entries(rawTags)
        .map(([name, confidence]) => ({ name, confidence: num(confidence) ?? 0 }))
        .sort((a, b) => b.confidence - a.confidence)
    : [];

  const sublocation = location?.['sublocation'];

  return {
    cloudAssetId: entry.assetId,
    path: entry.targetPath,
    folder: path.dirname(entry.targetPath),
    albumPath,
    groupName: parsed.group ?? (albumPath === null ? null : groupFromAlbumPath(albumPath)),
    year,
    month,
    day,
    sequence: parsed.sequence,
    dateSource,
    captureDate: hasRealCapture ? entry.captureDate : null,
    rating: num(firstUserValue(doc['ratings'])?.['rating']),
    flag: (() => {
      const flag = str(firstUserValue(doc['reviews'])?.['flag']);
      return flag === 'pick' || flag === 'reject' ? flag : null;
    })(),
    format: path.extname(entry.targetPath).slice(1).toLowerCase(),
    fileSize: entry.fileSize,
    sha256: entry.sha256,
    width: num(importSource?.['originalWidth']),
    height: num(importSource?.['originalHeight']),
    aestheticsScore: num(rec(doc['aesthetics'])?.['score']),
    cameraMake: str(rec(xmp?.['tiff'])?.['Make']),
    cameraModel: str(rec(xmp?.['tiff'])?.['Model']),
    lens: str(rec(xmp?.['aux'])?.['Lens']),
    iso: num(exif?.['ISOSpeedRatings']),
    aperture: ratio(exif?.['FNumber']),
    shutter: shutterText(exif?.['ExposureTime']),
    focalLength: ratio(exif?.['FocalLengthIn35mmFilm']) ?? ratio(exif?.['FocalLength']),
    latitude: num(location?.['latitude']),
    longitude: num(location?.['longitude']),
    altitude: num(location?.['altitude']),
    city: str(location?.['city']),
    state: str(location?.['state']),
    country: str(location?.['country']),
    countryCode: str(location?.['isoCountryCode']),
    sublocation: Array.isArray(sublocation) ? (str(sublocation[0]) ?? null) : null,
    title: str(dc?.['title']),
    description: str(dc?.['description']),
    hasDevelop: str(rec(doc['develop'])?.['xmpCameraRaw']) !== null,
    faces: faces(doc, context.faceNames),
    userKeywords,
    aiTags,
    albumPaths: context.albumPaths.get(entry.assetId) ?? [],
  };
}

/** Builds the album table, resolving each `YYYY-NN` against its photos' capture months. */
export function buildAlbumIndex(
  albumPaths: readonly string[],
  captureMonthsByAlbum: ReadonlyMap<string, readonly CaptureYearMonth[]>,
): Map<string, ParsedAlbumName> {
  const out = new Map<string, ParsedAlbumName>();
  for (const albumPath of albumPaths) {
    const leaf = albumPath.split('/').at(-1) ?? albumPath;
    const parsed = parseAlbumName(leaf);
    out.set(albumPath, resolveMonth(parsed, captureMonthsByAlbum.get(albumPath) ?? []));
  }
  return out;
}
