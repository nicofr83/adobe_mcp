import type Database from 'better-sqlite3';

export interface SearchArgs {
  text?: string;
  inImage?: string;
  year?: number;
  month?: number;
  dateFrom?: string;
  dateTo?: string;
  group?: string;
  album?: string;
  person?: string;
  city?: string;
  country?: string;
  bbox?: [number, number, number, number];
  camera?: string;
  lens?: string;
  isoMin?: number;
  isoMax?: number;
  ratingMin?: number;
  flag?: string;
  tag?: string;
  tagConfidenceMin?: number;
  aestheticsMin?: number;
  format?: string;
  hasFaces?: boolean;
  hasGps?: boolean;
  /**
   * A reason from `photo_doubts`, or `any` for all of them, or `none` for the
   * photographs nothing is holding up. Names the pass's own verdict, not the
   * photograph — `hasGps: false` says the camera recorded no position, while
   * `doubt: 'album-not-in-logbook'` says the logbook never named the place.
   */
  doubt?: string;
  limit?: number;
  offset?: number;
  sort?: 'date' | 'rating' | 'aesthetics' | 'path';
}

const SORTS: Record<string, string> = {
  date: 'p.year DESC, p.month DESC, p.day DESC, p.path',
  rating: 'p.rating DESC NULLS LAST, p.year DESC, p.path',
  aesthetics: 'p.aestheticsScore DESC NULLS LAST, p.path',
  path: 'p.path',
};

/**
 * Escapes a user string for FTS5, which would otherwise read `-` and `*` as syntax.
 *
 * `column` restricts the match to one FTS column. Without it a term matches
 * anywhere, and a folder name beats the picture: "recette" returns 745 photos
 * because they sit in `Gigi Recettes/`, while 69 carry the word in the image
 * itself. Both are legitimate answers to different questions, so the caller picks.
 *
 * Control characters are stripped alongside the FTS metacharacters: a NUL byte
 * truncates the query at the C string boundary, mid-literal, and SQLite raises
 * "unterminated string" out of a tool handler that does not catch it.
 */
function ftsQuery(text: string, column?: string): string {
  const prefix = column === undefined ? '' : `${column} : `;
  const terms = text
    .split(/\s+/u)
    .map((t) => t.replace(/["*^:()-]|[\u0000-\u001f\u007f]/gu, ' ').trim())
    .filter((t) => t.length > 0)
    .map((t) => `${prefix}"${t}"*`);
  return terms.join(' AND ');
}

interface Clauses {
  readonly where: string;
  readonly params: Record<string, unknown>;
}

function buildClauses(args: SearchArgs): Clauses {
  const where: string[] = [];
  const params: Record<string, unknown> = {};

  const eq = (column: string, key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    where.push(`${column} = @${key}`);
    params[key] = value;
  };
  const like = (column: string, key: string, value: string | undefined): void => {
    if (value === undefined) return;
    where.push(`${column} LIKE @${key} COLLATE NOCASE`);
    params[key] = `%${value}%`;
  };

  eq('p.year', 'year', args.year);
  eq('p.month', 'month', args.month);
  eq('p.flag', 'flag', args.flag);
  eq('p.format', 'format', args.format?.toLowerCase());
  like('p.groupName', 'group', args.group);
  like('p.albumPath', 'album', args.album);
  like('p.city', 'city', args.city);
  like('p.country', 'country', args.country);
  like('p.cameraModel', 'camera', args.camera);
  like('p.lens', 'lens', args.lens);

  if (args.dateFrom !== undefined) {
    where.push('p.captureDate >= @dateFrom');
    params['dateFrom'] = args.dateFrom;
  }
  if (args.dateTo !== undefined) {
    where.push('p.captureDate <= @dateTo');
    params['dateTo'] = args.dateTo;
  }
  if (args.ratingMin !== undefined) {
    where.push('p.rating >= @ratingMin');
    params['ratingMin'] = args.ratingMin;
  }
  if (args.isoMin !== undefined) {
    where.push('p.iso >= @isoMin');
    params['isoMin'] = args.isoMin;
  }
  if (args.isoMax !== undefined) {
    where.push('p.iso <= @isoMax');
    params['isoMax'] = args.isoMax;
  }
  if (args.aestheticsMin !== undefined) {
    where.push('p.aestheticsScore >= @aestheticsMin');
    params['aestheticsMin'] = args.aestheticsMin;
  }
  if (args.hasGps === true) where.push('p.latitude IS NOT NULL');
  if (args.hasGps === false) where.push('p.latitude IS NULL');

  if (args.doubt === 'any') {
    where.push('EXISTS (SELECT 1 FROM photo_doubts d WHERE d.photoId = p.id)');
  } else if (args.doubt === 'none') {
    where.push('NOT EXISTS (SELECT 1 FROM photo_doubts d WHERE d.photoId = p.id)');
  } else if (args.doubt !== undefined) {
    where.push(
      'EXISTS (SELECT 1 FROM photo_doubts d WHERE d.photoId = p.id AND d.reason = @doubt)',
    );
    params['doubt'] = args.doubt;
  }

  if (args.bbox !== undefined) {
    const [south, west, north, east] = args.bbox;
    where.push(
      'p.latitude BETWEEN @south AND @north AND p.longitude BETWEEN @west AND @east',
    );
    Object.assign(params, { south, west, north, east });
  }

  if (args.person !== undefined) {
    where.push(`EXISTS (SELECT 1 FROM photo_people pp JOIN people pe ON pe.id = pp.personId
                         WHERE pp.photoId = p.id AND pe.name LIKE @person COLLATE NOCASE)`);
    params['person'] = `%${args.person}%`;
  }
  if (args.hasFaces === true) {
    where.push('EXISTS (SELECT 1 FROM photo_people pp WHERE pp.photoId = p.id)');
  }

  if (args.tag !== undefined) {
    where.push(`EXISTS (SELECT 1 FROM photo_tags pt JOIN tags t ON t.id = pt.tagId
                         WHERE pt.photoId = p.id AND t.name LIKE @tag COLLATE NOCASE
                           AND (@tagConfidenceMin IS NULL OR pt.confidence IS NULL
                                OR pt.confidence >= @tagConfidenceMin))`);
    params['tag'] = `%${args.tag}%`;
    params['tagConfidenceMin'] = args.tagConfidenceMin ?? null;
  }

  // A filter the caller asked for must narrow or match nothing — never silently
  // vanish. `inImage: "*"` strips to no usable term, and dropping the clause
  // returned the whole library, which reads as "42 913 photos contain this text".
  // `0` rather than a sentinel FTS query: there is no token guaranteed absent
  // from a corpus of 42 913 photos, and the obvious candidate would embed the
  // NUL byte this function exists to strip.
  // Always the subquery form `p.id IN (SELECT rowid FROM photos_fts WHERE … MATCH ?)`.
  // Never `WHERE photos_fts MATCH ? AND rowid = ?`: on a contentless FTS5 table
  // that form silently IGNORES a BOUND rowid and returns the corpus count, while
  // the same query with a literal rowid returns 1. It fails as a wrong number,
  // not as an error, so it survives a casual test.
  if (args.text !== undefined && args.text.trim().length > 0) {
    const query = ftsQuery(args.text);
    if (query.length === 0) where.push('0');
    else {
      where.push('p.id IN (SELECT rowid FROM photos_fts WHERE photos_fts MATCH @fts)');
      params['fts'] = query;
    }
  }

  if (args.inImage !== undefined && args.inImage.trim().length > 0) {
    const query = ftsQuery(args.inImage, 'ocr');
    if (query.length === 0) where.push('0');
    else {
      where.push('p.id IN (SELECT rowid FROM photos_fts WHERE photos_fts MATCH @ftsOcr)');
      params['ftsOcr'] = query;
    }
  }

  return { where: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export interface PhotoSummary {
  id: number;
  path: string;
  date: string | null;
  year: number | null;
  month: number | null;
  group: string | null;
  album: string | null;
  rating: number | null;
  place: string | null;
  people: string | null;
  aesthetics: number | null;
}

export function searchPhotos(db: Database.Database, args: SearchArgs): {
  total: number;
  photos: PhotoSummary[];
} {
  const { where, params } = buildClauses(args);
  const limit = Math.min(args.limit ?? 25, 200);
  const offset = args.offset ?? 0;
  const order = SORTS[args.sort ?? 'date'] ?? SORTS['date'];

  const total = db
    .prepare<Record<string, unknown>, { c: number }>(`SELECT count(*) c FROM photos p ${where}`)
    .get(params)?.c ?? 0;

  const photos = db
    .prepare<Record<string, unknown>, PhotoSummary>(
      `SELECT p.id, p.path,
              CASE WHEN p.day IS NOT NULL
                   THEN printf('%04d-%02d-%02d', p.year, p.month, p.day)
                   WHEN p.month IS NOT NULL THEN printf('%04d-%02d', p.year, p.month)
                   WHEN p.year IS NOT NULL THEN printf('%04d', p.year) END AS date,
              p.year, p.month, p.groupName AS "group", p.albumPath AS album,
              p.rating, p.aestheticsScore AS aesthetics,
              nullif(trim(coalesce(p.city,'') || ' ' || coalesce(p.country,'')), '') AS place,
              (SELECT group_concat(pe.name, ', ') FROM photo_people pp
                 JOIN people pe ON pe.id = pp.personId WHERE pp.photoId = p.id) AS people
         FROM photos p ${where}
        ORDER BY ${order} LIMIT @__limit OFFSET @__offset`,
    )
    .all({ ...params, __limit: limit, __offset: offset });

  return { total, photos };
}

export function getPhoto(db: Database.Database, id: number): Record<string, unknown> | null {
  const photo = db
    .prepare<[number], Record<string, unknown>>('SELECT * FROM photos WHERE id = ?')
    .get(id);
  if (!photo) return null;

  const people = db
    .prepare<[number], { name: string; x: number; y: number; w: number; h: number }>(
      `SELECT pe.name, pp.x, pp.y, pp.w, pp.h FROM photo_people pp
         JOIN people pe ON pe.id = pp.personId WHERE pp.photoId = ? ORDER BY pe.name`,
    )
    .all(id);

  const tags = db
    .prepare<[number], { name: string; kind: string; confidence: number | null }>(
      `SELECT t.name, t.kind, pt.confidence FROM photo_tags pt
         JOIN tags t ON t.id = pt.tagId WHERE pt.photoId = ?
        ORDER BY t.kind, pt.confidence DESC NULLS LAST, t.name`,
    )
    .all(id);

  const albums = db
    .prepare<[number], { path: string }>(
      `SELECT a.path FROM photo_albums pa JOIN albums a ON a.id = pa.albumId
        WHERE pa.photoId = ? ORDER BY a.path`,
    )
    .all(id);

  // Its own field, never merged into captureDate. A reader has to be able to
  // tell a date inferred from the logbook from a date the camera recorded,
  // without knowing how this index was built — and `evidence` is what lets them
  // go and check it against the page.
  const proposal = db
    .prepare<[number], {
      date: string; dateSource: string; latitude: number | null; longitude: number | null;
      positionSource: string | null; evidence: string; spanHours: number | null; confidence: string;
    }>(
      `SELECT date, dateSource, latitude, longitude, positionSource, evidence,
              spanHours, confidence
         FROM photo_proposals WHERE photoId = ?`,
    )
    .get(id);

  // Beside the proposal, never inside the photograph. A doubt is an assertion
  // about the pass — "the logbook never names this album" — and folding it into
  // the photo's own fields would make it read as something the camera said.
  const doubt = db
    .prepare<[number], { albumPath: string; reason: string }>(
      'SELECT albumPath, reason FROM photo_doubts WHERE photoId = ?',
    )
    .get(id);

  return {
    ...photo,
    people,
    keywords: tags.filter((t) => t.kind === 'user').map((t) => t.name),
    aiTags: tags.filter((t) => t.kind === 'ai').map((t) => ({ name: t.name, confidence: t.confidence })),
    albums: albums.map((a) => a.path),
    ...(proposal === undefined
      ? {}
      : { proposal: { ...proposal, evidence: JSON.parse(proposal.evidence) as string[] } }),
    ...(doubt === undefined ? {} : { doubt }),
  };
}

export function listPeople(db: Database.Database, q?: string, limit = 100): unknown[] {
  return db
    .prepare<Record<string, unknown>, unknown>(
      `SELECT pe.name, count(DISTINCT pp.photoId) AS photos
         FROM people pe JOIN photo_people pp ON pp.personId = pe.id
        ${q ? 'WHERE pe.name LIKE @q COLLATE NOCASE' : ''}
        GROUP BY pe.id ORDER BY photos DESC LIMIT @limit`,
    )
    .all({ q: `%${q ?? ''}%`, limit });
}

export function listAlbums(db: Database.Database, set?: string, year?: number): unknown[] {
  return db
    .prepare<Record<string, unknown>, unknown>(
      `SELECT a.path, a.setName, a.albumName, a.groupName, a.year, a.month,
              count(pa.photoId) AS photos
         FROM albums a LEFT JOIN photo_albums pa ON pa.albumId = a.id
        WHERE (@set IS NULL OR a.setName LIKE @set COLLATE NOCASE)
          AND (@year IS NULL OR a.year = @year)
        GROUP BY a.id ORDER BY a.path`,
    )
    .all({ set: set === undefined ? null : `%${set}%`, year: year ?? null });
}

export function listGroups(db: Database.Database, year?: number): unknown[] {
  return db
    .prepare<Record<string, unknown>, unknown>(
      `SELECT groupName AS "group", min(year) AS firstYear, max(year) AS lastYear,
              count(*) AS photos
         FROM photos WHERE groupName IS NOT NULL
          AND (@year IS NULL OR year = @year)
        GROUP BY groupName ORDER BY photos DESC`,
    )
    .all({ year: year ?? null });
}

export function listPlaces(db: Database.Database, level: 'city' | 'state' | 'country'): unknown[] {
  const column = { city: 'city', state: 'state', country: 'country' }[level];
  return db
    .prepare<[], unknown>(
      `SELECT ${column} AS place, country, count(*) AS photos
         FROM photos WHERE ${column} IS NOT NULL
        GROUP BY ${column} ORDER BY photos DESC`,
    )
    .all();
}

export function stats(db: Database.Database, by: string): unknown {
  const columns: Record<string, string> = {
    year: 'year', camera: 'cameraModel', lens: 'lens', country: 'country',
    group: 'groupName', format: 'format',
  };
  if (by === 'person') {
    return db
      .prepare<[], unknown>(
        `SELECT pe.name AS key, count(DISTINCT pp.photoId) AS photos
           FROM people pe JOIN photo_people pp ON pp.personId = pe.id
          GROUP BY pe.id ORDER BY photos DESC`,
      )
      .all();
  }
  if (by === 'duplicates') {
    return db
      .prepare<[], unknown>(
        `SELECT sha256, count(*) AS copies, group_concat(path, char(10)) AS paths
           FROM photos WHERE sha256 IS NOT NULL
          GROUP BY sha256 HAVING copies > 1 ORDER BY copies DESC LIMIT 200`,
      )
      .all();
  }
  const column = columns[by];
  if (column === undefined) throw new Error(`Unknown grouping: ${by}`);
  return db
    .prepare<[], unknown>(
      `SELECT ${column} AS key, count(*) AS photos FROM photos
        WHERE ${column} IS NOT NULL GROUP BY ${column} ORDER BY photos DESC`,
    )
    .all();
}

export function timeline(
  db: Database.Database,
  granularity: 'year' | 'month',
  args: SearchArgs,
): unknown[] {
  const { where, params } = buildClauses(args);
  const bucket = granularity === 'year'
    ? "printf('%04d', p.year)"
    : "printf('%04d-%02d', p.year, p.month)";
  return db
    .prepare<Record<string, unknown>, unknown>(
      `SELECT ${bucket} AS bucket, count(*) AS photos FROM photos p
        ${where === '' ? 'WHERE' : `${where} AND`} p.year IS NOT NULL
        GROUP BY bucket ORDER BY bucket`,
    )
    .all(params);
}
