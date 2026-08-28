import type { Box } from './places.ts';
import type { IdentifiedFix } from './propose.ts';
import type Database from 'better-sqlite3';

export interface Visit {
  /** Calendar days, as the logbook wrote them. */
  readonly from: string;
  readonly to: string;
  readonly fixes: readonly IdentifiedFix[];
}

/**
 * A gap this long between two fixes in the same box is two calls, not one stay.
 *
 * Three weeks is comfortably longer than any stay's internal silence in this
 * book — the boat is logged most days it moves — and comfortably shorter than
 * a season away.
 */
const VISIT_GAP_DAYS = 21;

/**
 * The stays the logbook records inside a box, in order.
 *
 * Positions, not words. A fix inside the box is the boat being there, whatever
 * the page happened to call the anchorage that day and whether it named it at
 * all. Every stay is returned rather than the densest one: a place called at
 * twice is a question for a person, and answering it here by picking the
 * fatter cluster would hide the choice instead of putting it.
 *
 * `years` is the album's, and it is the only part of an album name used as a
 * date. Without it Sainte-Lucie brackets 1 588 days wide, from the first call
 * to the last.
 */
export function visitsInBox(
  db: Database.Database,
  box: Box,
  years: [number, number] | null,
): Visit[] {
  const [south, north, west, east] = box;
  const inYears = years === null ? '' : ' AND date >= ? AND date <= ?';
  const yearParams = years === null ? [] : [`${years[0]}-01-01`, `${years[1]}-12-31`];
  const rows = db.prepare(
    `SELECT id, date, time, latitude, longitude FROM log_entries
      WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?${inYears}
      ORDER BY date, coalesce(time, '00:00')`,
  ).all(south, north, west, east, ...yearParams) as {
    id: string; date: string; time: string | null; latitude: number; longitude: number;
  }[];

  const visits: Visit[] = [];
  let current: { date: string; fixes: IdentifiedFix[]; from: string } | null = null;
  for (const row of rows) {
    const fix: IdentifiedFix = {
      id: row.id,
      at: Date.parse(`${row.date}T${row.time ?? '12:00'}:00Z`),
      lat: row.latitude,
      lon: row.longitude,
    };
    const gap = current === null
      ? 0
      : (Date.parse(row.date) - Date.parse(current.date)) / 86400000;
    if (current === null || gap > VISIT_GAP_DAYS) {
      if (current !== null) visits.push({ from: current.from, to: current.date, fixes: current.fixes });
      current = { date: row.date, from: row.date, fixes: [fix] };
      continue;
    }
    current.fixes.push(fix);
    current.date = row.date;
  }
  if (current !== null) visits.push({ from: current.from, to: current.date, fixes: current.fixes });
  return visits;
}
