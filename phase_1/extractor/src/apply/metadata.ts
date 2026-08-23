/**
 * Turns one raw Lightroom asset document into the flat set of facts that go into
 * an XMP packet. Kept separate from rendering so the mapping can be tested without
 * parsing XML, and separate from the catalog so it needs no database.
 */

export interface FaceRegion {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface AssetMetadata {
  readonly rating: number | null;
  readonly flag: 'pick' | 'reject' | null;
  /** Flat keyword leaves for `dc:subject`. */
  readonly keywords: readonly string[];
  /** `Parent|Child|Leaf` paths for `lr:hierarchicalSubject`. */
  readonly hierarchicalKeywords: readonly string[];
  readonly title: string | null;
  readonly description: string | null;
  readonly creator: readonly string[];
  readonly rights: string | null;
  readonly gps: { readonly lat: number; readonly lon: number; readonly alt: number | null } | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly country: string | null;
  readonly countryCode: string | null;
  readonly location: string | null;
  readonly captureDate: string | null;
  readonly make: string | null;
  readonly model: string | null;
  readonly lens: string | null;
  readonly regions: readonly FaceRegion[];
  readonly regionDimensions: { readonly w: number; readonly h: number } | null;
  /** The verbatim `crs:` document Lightroom authored, or null when absent. */
  readonly cameraRawXmp: string | null;
}

export interface ExtractOptions {
  /** Album paths this asset belongs to, e.g. `2015/zoo`. */
  readonly albumPaths: readonly string[];
  /**
   * Face id to display name. Keyed by **face** id, not person id: an asset's
   * RegionList keys are face ids, and the face-to-person mapping lives in the
   * separate `Managed Catalog.wfindex` file. See `catalog/faceIndex.ts`.
   */
  readonly faceNames: ReadonlyMap<string, string>;
  /**
   * Minimum confidence for an Adobe auto-tag to become a keyword. Every tag would
   * mean 723 784 keywords across 5 528 distinct terms in this library, which buries
   * the real keywords; 70 keeps 144 782 across 1 592 terms.
   */
  readonly autoTagThreshold: number;
}

type Doc = Record<string, unknown>;

const rec = (v: unknown): Doc | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Doc) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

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

/**
 * 830 assets carry `captureDate: "0000-00-00T00:00:00"` — Lightroom does not know
 * when they were taken, and none of them has a usable EXIF date either. Writing the
 * placeholder through would show as a year-zero date in Lightroom Classic; leaving
 * the field out shows as no date, which is the truth.
 */
function realCaptureDate(value: string | null): string | null {
  if (value === null) return null;
  return /^0{4}-0{2}-0{2}/.test(value) ? null : value;
}

function autoTagKeywords(doc: Doc, threshold: number): string[] {
  const tags = rec(rec(doc['autoTags'])?.['tags']);
  if (!tags) return [];
  return Object.entries(tags)
    .filter(([, confidence]) => (num(confidence) ?? 0) >= threshold)
    .map(([tag]) => tag)
    .sort();
}

/** `dc.subject` arrives as `{ "mariage damien": true }`, not as a list. */
function userKeywords(dc: Doc | null): string[] {
  const subject = rec(dc?.['subject']);
  if (!subject) return [];
  return Object.entries(subject)
    .filter(([, on]) => on !== false)
    .map(([keyword]) => keyword)
    .sort();
}

function faceRegions(doc: Doc, faceNames: ReadonlyMap<string, string>): {
  regions: FaceRegion[];
  dimensions: { w: number; h: number } | null;
} {
  const regions = rec(rec(rec(doc['xmp'])?.['mwg-rs'])?.['Regions']);
  const list = rec(regions?.['RegionList']);
  if (!list) return { regions: [], dimensions: null };

  const applied = rec(regions?.['AppliedToDimensions']);
  const w = num(applied?.['w']);
  const h = num(applied?.['h']);

  const out: FaceRegion[] = [];
  for (const [faceId, value] of Object.entries(list)) {
    // Only named faces are worth exporting: of 32 723 regions, 13 620 resolve to
    // one of 351 named people; the rest are anonymous clusters that would fill
    // Lightroom's People view with empty entries.
    const name = faceNames.get(faceId);
    if (name === undefined) continue;
    const area = rec(rec(value)?.['Area']);
    const x = num(area?.['x']);
    const y = num(area?.['y']);
    const aw = num(area?.['w']);
    const ah = num(area?.['h']);
    if (x === null || y === null || aw === null || ah === null) continue;
    out.push({ name, x, y, w: aw, h: ah });
  }
  out.sort((a, b) => a.name.localeCompare(b.name) || a.x - b.x);
  return { regions: out, dimensions: w !== null && h !== null ? { w, h } : null };
}

export function extractMetadata(doc: Doc, options: ExtractOptions): AssetMetadata {
  const xmp = rec(doc['xmp']);
  const dc = rec(xmp?.['dc']);
  const location = rec(doc['location']);
  const photoshop = rec(xmp?.['photoshop']);
  const iptc = rec(xmp?.['iptcCore']);

  const ratingEntry = firstUserValue(doc['ratings']);
  const rating = num(ratingEntry?.['rating']);

  const flagRaw = str(firstUserValue(doc['reviews'])?.['flag']);
  const flag = flagRaw === 'pick' || flagRaw === 'reject' ? flagRaw : null;

  const keywords = userKeywords(dc);
  const aiTags = autoTagKeywords(doc, options.autoTagThreshold);

  const hierarchical = [
    ...options.albumPaths.map((p) => `Albums|${p.split('/').join('|')}`),
    ...keywords,
    ...aiTags.map((t) => `AI|${t}`),
    ...(flag ? [`Flag|${flag === 'pick' ? 'Pick' : 'Reject'}`] : []),
  ];

  const { regions, dimensions } = faceRegions(doc, options.faceNames);

  const lat = num(location?.['latitude']);
  const lon = num(location?.['longitude']);

  const subLocation = location?.['sublocation'];
  const sublocationText = Array.isArray(subLocation) ? (str(subLocation[0]) ?? null) : null;

  return {
    rating,
    flag,
    // Face names double as keywords so people stay searchable even if Lightroom
    // ignores the region block on a given format.
    keywords: [...new Set([...keywords, ...aiTags, ...regions.map((r) => r.name)])].sort(),
    hierarchicalKeywords: [
      ...new Set([...hierarchical, ...regions.map((r) => `People|${r.name}`)]),
    ].sort(),
    title: str(dc?.['title']),
    description: str(dc?.['description']),
    creator: Array.isArray(dc?.['creator'])
      ? dc['creator'].filter((c): c is string => typeof c === 'string')
      : [],
    rights: str(dc?.['rights']),
    gps: lat !== null && lon !== null ? { lat, lon, alt: num(location?.['altitude']) } : null,
    city: str(location?.['city']) ?? str(photoshop?.['City']),
    state: str(location?.['state']) ?? str(photoshop?.['State']),
    country: str(location?.['country']) ?? str(photoshop?.['Country']),
    countryCode: str(location?.['isoCountryCode']) ?? str(iptc?.['CountryCode']),
    location: sublocationText ?? str(iptc?.['Location']),
    captureDate: realCaptureDate(str(doc['captureDate'])),
    make: str(rec(xmp?.['tiff'])?.['Make']),
    model: str(rec(xmp?.['tiff'])?.['Model']),
    lens: str(rec(xmp?.['aux'])?.['Lens']),
    regions,
    regionDimensions: dimensions,
    cameraRawXmp: str(rec(doc['develop'])?.['xmpCameraRaw']),
  };
}
