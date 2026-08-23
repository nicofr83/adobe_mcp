/**
 * Album folder names carry the date and the name of the outing.
 *
 * Measured over the 682 albums in this library: 351 are `YYYY-MM-DD <group>`,
 * 135 are `YYYY-NN <group>`, 47 are a bare `YYYY`, 9 are `YYYY <group>`, and 137
 * carry no date at all. So 545 of 682 yield a date, and what follows it names the
 * trip, event or outing.
 */

export type DateSource =
  | 'folder-exact'
  | 'folder-month'
  | 'folder-month-assumed'
  | 'folder-sequence'
  | 'folder-year'
  | 'capture-date'
  | 'none';

export interface ParsedAlbumName {
  readonly year: number | null;
  readonly month: number | null;
  readonly day: number | null;
  /** A week or trip number when the second component cannot be a month. */
  readonly sequence: number | null;
  /** The outing: the name with its date prefix removed. */
  readonly group: string | null;
  readonly dateSource: DateSource;
}

/** Folders that are buckets from the export, not real albums. */
export const SYNTHETIC_FOLDERS = new Set(['_root', 'a_deplacer']);

const clean = (rest: string): string | null => {
  const trimmed = rest.replace(/^[\s._-]+/u, '').trim();
  return trimmed.length > 0 ? trimmed : null;
};

const EXACT = /^(\d{4})-(\d{2})-(\d{2})(.*)$/u;
const YEAR_NN = /^(\d{4})-(\d{1,2})(?![\d-])(.*)$/u;
const SHORT_YEAR_NN = /^(\d{2})-(\d{2})\s+(.*)$/u;
const YEAR_ONLY = /^(\d{4})(?![\d-])(.*)$/u;

/**
 * Parses one album folder name.
 *
 * `YYYY-NN` is genuinely ambiguous: `1999-07 Nans les Pins` is July, `2002-24 TCI`
 * cannot be a month. 73 albums have NN under 13 and 62 have it between 13 and 53,
 * so the number alone never settles it — `resolveMonth` does, from the photos.
 */
export function parseAlbumName(name: string): ParsedAlbumName {
  const none: ParsedAlbumName = {
    year: null, month: null, day: null, sequence: null, group: null, dateSource: 'none',
  };

  const exact = EXACT.exec(name);
  if (exact) {
    const [, y, m, d, rest] = exact;
    const month = Number(m);
    const day = Number(d);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        year: Number(y), month, day, sequence: null,
        group: clean(rest ?? ''), dateSource: 'folder-exact',
      };
    }
  }

  const yearNn = YEAR_NN.exec(name);
  if (yearNn) {
    const [, y, nn, rest] = yearNn;
    const value = Number(nn);
    // Reported as a sequence; a caller with the album's capture dates can promote
    // it to a month through resolveMonth.
    return {
      year: Number(y),
      month: null,
      day: null,
      sequence: value,
      group: clean(rest ?? ''),
      dateSource: 'folder-sequence',
    };
  }

  const shortYear = SHORT_YEAR_NN.exec(name);
  if (shortYear) {
    const [, yy, mm, rest] = shortYear;
    const month = Number(mm);
    // Two-digit years in this library are 1980s–1990s scans, never 2000s.
    const year = 1900 + Number(yy);
    if (month >= 1 && month <= 12) {
      return {
        year, month, day: null, sequence: null,
        group: clean(rest ?? ''), dateSource: 'folder-month',
      };
    }
  }

  const yearOnly = YEAR_ONLY.exec(name);
  if (yearOnly) {
    const [, y, rest] = yearOnly;
    return {
      year: Number(y), month: null, day: null, sequence: null,
      group: clean(rest ?? ''), dateSource: 'folder-year',
    };
  }

  return { ...none, group: clean(name) };
}

/** A capture date reduced to the parts that matter for disambiguation. */
export interface CaptureYearMonth {
  readonly year: number;
  readonly month: number;
}

/**
 * Decides whether a `YYYY-NN` folder meant a month.
 *
 * Capture dates only get a say when their **year matches the folder's**. Half this
 * library is scanned film: `1992-08 Empuria Brava` holds photos stamped 2013-12-29,
 * because that is when they were scanned, not when they were taken. Letting those
 * dates vote rejected the month in 70 of 73 candidate albums — the folder name,
 * written by a person who was there, was right and the metadata was not.
 *
 * So: same-year capture dates that agree confirm the month; same-year dates that
 * disagree prove the number is a week or trip number; no same-year dates at all
 * means the folder is the only witness, and a number under 13 is taken as a month
 * and marked as assumed.
 */
export function resolveMonth(
  parsed: ParsedAlbumName,
  captures: readonly CaptureYearMonth[],
): ParsedAlbumName {
  if (parsed.dateSource !== 'folder-sequence' || parsed.sequence === null) return parsed;
  const nn = parsed.sequence;
  if (nn < 1 || nn > 12) return parsed;

  const sameYear = parsed.year === null
    ? []
    : captures.filter((c) => c.year === parsed.year && c.month >= 1 && c.month <= 12);

  if (sameYear.length === 0) {
    return { ...parsed, month: nn, sequence: null, dateSource: 'folder-month-assumed' };
  }

  const matching = sameYear.filter((c) => c.month === nn).length;
  // A clear majority is enough: a trip can spill a few frames into the next month.
  if (matching / sameYear.length < 0.6) return parsed;

  return { ...parsed, month: nn, sequence: null, dateSource: 'folder-month' };
}

/**
 * The outing name for a photo, from its album path.
 * `2015/2015-12-30 zoo` gives `zoo`; a synthetic bucket gives nothing.
 */
export function groupFromAlbumPath(albumPath: string): string | null {
  const segments = albumPath.split('/').filter((s) => s.length > 0);
  const leaf = segments.at(-1);
  if (leaf === undefined) return null;
  if (segments.some((s) => SYNTHETIC_FOLDERS.has(s))) return null;
  return parseAlbumName(leaf).group;
}
