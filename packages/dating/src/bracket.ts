import { placesForAlbum } from './places.ts';
import type { Annotation } from './annotations.ts';
import { visitsInBox, type Visit } from './visits.ts';
import type { IdentifiedFix, Window } from './propose.ts';
import type { UnresolvedReason } from './unresolved.ts';
import type Database from 'better-sqlite3';

/** One stay the album could be, when the logbook offers more than one. */
export interface Candidate {
  readonly place: string;
  readonly from: string;
  readonly to: string;
  readonly fixes: number;
}

/**
 * A window, or the reason there is none.
 *
 * The reason is only knowable here, while the decision is being taken. Returned
 * `null` and it is gone: the caller sees an album it cannot date and cannot say
 * why, and neither can anyone reading the store six months later.
 *
 * `candidates` carries the same idea one step further. An album whose place the
 * boat called at twice is not a failure — it is a question, and a question is
 * only answerable if it arrives with its options.
 */
export type Bracket =
  | { readonly window: Window; readonly reason: null; readonly candidates: null }
  | {
    readonly window: null;
    readonly reason: UnresolvedReason;
    readonly candidates: readonly Candidate[] | null;
  };

/**
 * The years an album can belong to.
 *
 * The prefix `1999-03` is not a March and not a third leg — those figures were
 * never reconciled with the documents and can be months out, the year with
 * them. But its first four digits are a year, and the parent folder is a year
 * or a range of two. That much of the name is a date, and without it a place
 * the boat visited twice brackets to the span between the visits: Sainte-Lucie
 * came out 1 588 days wide on the real data.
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

/**
 * A stay leaves a trail; a fix going by does not.
 *
 * Three positions inside the box is the floor. It is not a count of days —
 * eleven fixes across the Caicos bank on 14 March 2002 are a passage the camera
 * was certainly out for, and the whole album is that one day. It is a count of
 * evidence: two fixes at Sainte-Lucie in October, against five in July, are the
 * boat passing rather than staying, and letting them stand as a rival stay
 * turns an album that brackets cleanly into a question nobody needs to answer.
 */
const MIN_FIXES = 3;

/**
 * The stay a person chose for this album, if one was written down.
 *
 * `several-visits` is a question, and this is where its answer comes back in.
 * It is read before anything is computed and it overrules everything, the year
 * filter included: whoever looked at the photographs knows things the album's
 * name does not say, and the pass asked them precisely because it could not
 * tell. The last annotation wins, so a second thought settles it.
 */
function chosenStay(
  albumPath: string, annotations: readonly Annotation[],
): { from: string; to: string } | null {
  let chosen: { from: string; to: string } | null = null;
  for (const a of annotations) {
    if (a.kind !== 'dating' || a.target.type !== 'album' || String(a.target.id) !== albumPath) continue;
    const value = a.value as { from?: unknown; to?: unknown };
    if (typeof value.from === 'string' && typeof value.to === 'string') {
      chosen = { from: value.from, to: value.to };
    }
  }
  return chosen;
}

/** The positions the logbook holds between two days, inclusive. */
function fixesBetween(db: Database.Database, from: string, to: string): IdentifiedFix[] {
  const rows = db.prepare(
    `SELECT id, date, time, latitude, longitude FROM log_entries
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND date >= ? AND date <= ?
      ORDER BY date, coalesce(time, '00:00')`,
  ).all(from, to) as {
    id: string; date: string; time: string | null; latitude: number; longitude: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    at: Date.parse(`${r.date}T${r.time ?? '12:00'}:00Z`),
    lat: r.latitude,
    lon: r.longitude,
  }));
}

/** The years the logbook itself covers, or null for an empty book. */
function logbookYears(db: Database.Database): [number, number] | null {
  const span = db.prepare(
    'SELECT min(date) AS first, max(date) AS last FROM log_entries',
  ).get() as { first: string | null; last: string | null };
  if (span.first === null || span.last === null) return null;
  return [Number(span.first.slice(0, 4)), Number(span.last.slice(0, 4))];
}

/**
 * A window for an album, from where the boat was rather than from what the page
 * called it.
 *
 * Matching an album name against the logbook's text was the first attempt and
 * it failed in both directions: `2000-09 Ste Lucie` matched `ste` inside Marina
 * Ste Croix and Juste au Sud, and `2002-24 TCI` matched nothing at all in a
 * book that writes Turks, Caicos, Provo and Grand Turk. Positions do not have
 * that problem. The album name is used for two things only — which place, and
 * which year — and the logbook's own coordinates answer everything else.
 *
 * Every place the album names must pin down exactly one stay. Half an answer is
 * refused rather than stretched: an album called `Venezuela - Martinique` whose
 * Martinique end is a single fix would otherwise bracket to a Venezuelan stay
 * that is not the crossing it is named for.
 */
export function windowForAlbum(
  db: Database.Database,
  albumPath: string,
  annotations: readonly Annotation[] = [],
): Bracket {
  const chosen = chosenStay(albumPath, annotations);
  if (chosen !== null) {
    const fixes = fixesBetween(db, chosen.from, chosen.to);
    const from = fixes[0]?.at ?? Date.parse(`${chosen.from}T00:00:00Z`);
    const to = fixes[fixes.length - 1]?.at ?? Date.parse(`${chosen.to}T23:59:00Z`);
    return { window: { from, to: to > from ? to : from + 3.6e6, fixes }, reason: null, candidates: null };
  }

  // Asked first, and before the place: an album from 2003 cannot be dated from
  // a book that stops in 2002 whatever it is named after, and a reason drawn
  // from the place would send a reader back to pages that cannot hold the
  // answer — or worse, to add a gazetteer entry that would change nothing.
  const years = yearsForAlbum(albumPath);
  const covered = logbookYears(db);
  if (years !== null && covered !== null && (years[1] < covered[0] || years[0] > covered[1])) {
    return { window: null, reason: 'out-of-logbook-period', candidates: null };
  }

  const places = placesForAlbum(albumPath);
  if (places.length === 0) return { window: null, reason: 'no-place-in-name', candidates: null };

  const found = places.map((place) => {
    const visits = visitsInBox(db, place.box, years);
    return { place, visits, stays: visits.filter((v) => v.fixes.length >= MIN_FIXES) };
  });

  if (found.every((f) => f.visits.length === 0)) {
    return { window: null, reason: 'place-not-on-track', candidates: null };
  }

  const ambiguous = found.filter((f) => f.stays.length > 1);
  if (ambiguous.length > 0) {
    return {
      window: null,
      reason: 'several-visits',
      candidates: ambiguous.flatMap((f) => f.stays.map((v): Candidate => ({
        place: f.place.name, from: v.from, to: v.to, fixes: v.fixes.length,
      }))),
    };
  }

  if (!found.every((f) => f.stays.length === 1)) {
    return { window: null, reason: 'not-a-stay', candidates: null };
  }

  // One stay per named place, so the album is that stay or the passage between
  // them. Either way the span runs from the earliest fix to the latest, and
  // every fix in between is a real position of the boat.
  const fixes: IdentifiedFix[] = found
    .flatMap((f) => (f.stays[0] as Visit).fixes)
    .sort((a, b) => a.at - b.at);
  const from = (fixes[0] as IdentifiedFix).at;
  const to = (fixes[fixes.length - 1] as IdentifiedFix).at;

  return {
    window: { from, to: to > from ? to : from + 3.6e6, fixes },
    reason: null,
    candidates: null,
  };
}
