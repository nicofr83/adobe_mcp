import type { IdentifiedFix, Window } from './propose.ts';
import type { UnresolvedReason } from './unresolved.ts';
import type Database from 'better-sqlite3';

/**
 * A window, or the reason there is none.
 *
 * The reason is only knowable here, while the decision is being taken. Returned
 * `null` and it is gone: the caller sees an album it cannot date and cannot say
 * why, and neither can anyone reading the store six months later.
 */
export type Bracket =
  | { readonly window: Window; readonly reason: null }
  | { readonly window: null; readonly reason: UnresolvedReason };

/** Noise words that appear in album names and identify nothing. */
const STOP = new Set(['to', 'check', 'tocheck', 'the', 'les', 'des', 'de', 'du', 'et', 'a']);

/**
 * Place names from an album path.
 *
 * The numeric prefix is deliberately dropped. `1999-03 Lisboa Madere` looks like
 * March but the Word narrative dates that departure 23 September 1999, and
 * `1999-01 Maldives (mars)` is prefixed 01 while its own name says March. The
 * prefix is sometimes a month and sometimes a rank, and nothing in the string
 * says which — so it is not used as evidence at all.
 */
export function placeTermsFor(albumPath: string): string[] {
  const leaf = albumPath.split('/').pop() ?? '';
  return leaf
    .replace(/^\d{4}(?:-\d{1,2})?/u, ' ')
    .split(/[^\p{L}]+/u)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/u.test(w));
}

/**
 * The span of log entries whose remarks or place names mention this album.
 *
 * Only entries carrying a coordinate can bound a window, since the whole point
 * is to interpolate a position inside it.
 */
/**
 * The years an album can belong to.
 *
 * The prefix `1999-03` is not a March and not a third leg — that argument is in
 * `placeTermsFor` and it stands. But its first four digits are a year, and the
 * parent folder is a year or a range of two. That much of the name is a date,
 * and without it a place the boat visited twice brackets to the span between
 * the visits: Ste Lucie came out 1 588 days wide on the real data.
 */
export function yearsForAlbum(albumPath: string): [number, number] | null {
  const [parent, leaf] = albumPath.includes('/')
    ? [albumPath.slice(0, albumPath.indexOf('/')), albumPath.slice(albumPath.indexOf('/') + 1)]
    : ['', albumPath];

  const own = /^(\d{4})\b/u.exec(leaf.trim());
  if (own !== null) {
    const year = Number(own[1]);
    return [year, year];
  }
  const range = /^(\d{4})(?:\s*-\s*(\d{4}))?/u.exec(parent.trim());
  if (range === null) return null;
  const from = Number(range[1]);
  return [from, range[2] === undefined ? from : Number(range[2])];
}

/** A gap this long between two mentions is two visits, not one stay. */
const VISIT_GAP_DAYS = 21;

/**
 * The densest run of mentions, not the span between the first and the last.
 *
 * A place named in an album is a stay of days. Matching every mention of it in
 * five years of logbook and taking min-to-max produced windows over a year
 * wide, inside which an interpolated position means nothing.
 */
function densestVisit<T extends { date: string }>(matched: readonly T[]): T[] {
  const clusters: T[][] = [];
  let current: T[] = [];
  for (const row of matched) {
    const previous = current[current.length - 1];
    const gap = previous === undefined
      ? 0
      : (Date.parse(row.date) - Date.parse(previous.date)) / 86400000;
    if (previous !== undefined && gap > VISIT_GAP_DAYS) {
      clusters.push(current);
      current = [];
    }
    current.push(row);
  }
  if (current.length > 0) clusters.push(current);
  return clusters.reduce((best, c) => (c.length > best.length ? c : best), clusters[0] ?? []);
}

/**
 * A stay leaves a trail; a word does not.
 *
 * Audited over the real logbook: 15 of the 25 albums that matched rested on one
 * or two mentions, and they carried most of the proposals. `2002-30 voyage en
 * france` matched a single remark — "Arrivée Cumanagoto ~ Gilis en France" —
 * and dated 43 photographs of a trip to France to an arrival in Venezuela. The
 * word was on the page; the boat was not.
 *
 * Three mentions across two distinct days is the floor for calling it a stay.
 * It costs coverage — and the coverage it costs was wrong.
 */
const MIN_MENTIONS = 3;
const MIN_DAYS = 2;

function isStay(matched: readonly { date: string }[]): boolean {
  if (matched.length < MIN_MENTIONS) return false;
  return new Set(matched.map((r) => r.date)).size >= MIN_DAYS;
}

/**
 * The years the logbook itself covers, or null for an empty book.
 *
 * Cheap enough to ask per album — a min/max over an indexed column, against the
 * 25-odd albums this pass walks — and asking keeps the function self-contained.
 */
function logbookYears(db: Database.Database): [number, number] | null {
  const span = db.prepare(
    'SELECT min(date) AS first, max(date) AS last FROM log_entries',
  ).get() as { first: string | null; last: string | null };
  if (span.first === null || span.last === null) return null;
  return [Number(span.first.slice(0, 4)), Number(span.last.slice(0, 4))];
}

export function windowForAlbum(db: Database.Database, albumPath: string): Bracket {
  const terms = placeTermsFor(albumPath);
  if (terms.length === 0) return { window: null, reason: 'no-place-in-name' };

  const years = yearsForAlbum(albumPath);
  const covered = logbookYears(db);
  // Checked before the search, not after it: an album from 2003 finds nothing
  // for the same reason every time, and `album-not-in-logbook` would send a
  // reader back to pages that cannot hold the answer.
  if (years !== null && covered !== null && (years[1] < covered[0] || years[0] > covered[1])) {
    return { window: null, reason: 'out-of-logbook-period' };
  }

  const like = terms.map(() => '(lower(coalesce(remark, \'\')) LIKE ? OR lower(coalesce(placeName, \'\')) LIKE ?)').join(' OR ');
  const params = terms.flatMap((t) => [`%${t}%`, `%${t}%`]);
  const inYears = years === null ? '' : ' AND date >= ? AND date <= ?';
  const yearParams = years === null ? [] : [`${years[0]}-01-01`, `${years[1]}-12-31`];
  const all = db.prepare(
    `SELECT date, time FROM log_entries WHERE (${like})${inYears}
      ORDER BY date, coalesce(time, '00:00')`,
  ).all(...params, ...yearParams) as { date: string; time: string | null }[];
  if (all.length === 0) return { window: null, reason: 'album-not-in-logbook' };
  const matched = densestVisit(all);
  if (!isStay(matched)) return { window: null, reason: 'not-a-stay' };

  const first = matched[0] as (typeof matched)[number];
  const last = matched[matched.length - 1] as (typeof matched)[number];
  const from = Date.parse(`${first.date}T${first.time ?? '00:00'}:00Z`);
  const to = Date.parse(`${last.date}T${last.time ?? '23:59'}:00Z`);

  const fixes = db.prepare(
    `SELECT id, date, time, latitude, longitude FROM log_entries
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
        AND date >= ? AND date <= ?
      ORDER BY date, coalesce(time, '00:00')`,
  ).all(first.date, last.date) as {
    id: string; date: string; time: string | null; latitude: number; longitude: number;
  }[];

  return {
    window: {
      from,
      to: to > from ? to : from + 3.6e6,
      fixes: fixes.map((f): IdentifiedFix => ({
        id: f.id,
        at: Date.parse(`${f.date}T${f.time ?? '12:00'}:00Z`),
        lat: f.latitude,
        lon: f.longitude,
      })),
    },
    reason: null,
  };
}
