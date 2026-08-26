import type Database from 'better-sqlite3';
import type { IdentifiedFix, Window } from './propose.ts';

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
export function windowForAlbum(db: Database.Database, albumPath: string): Window | null {
  const terms = placeTermsFor(albumPath);
  if (terms.length === 0) return null;

  const like = terms.map(() => '(lower(coalesce(remark, \'\')) LIKE ? OR lower(coalesce(placeName, \'\')) LIKE ?)').join(' OR ');
  const params = terms.flatMap((t) => [`%${t}%`, `%${t}%`]);
  const matched = db.prepare(
    `SELECT date, time FROM log_entries WHERE ${like} ORDER BY date, coalesce(time, '00:00')`,
  ).all(...params) as { date: string; time: string | null }[];
  if (matched.length === 0) return null;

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
    from,
    to: to > from ? to : from + 3.6e6,
    fixes: fixes.map((f): IdentifiedFix => ({
      id: f.id,
      at: Date.parse(`${f.date}T${f.time ?? '12:00'}:00Z`),
      lat: f.latitude,
      lon: f.longitude,
    })),
  };
}
