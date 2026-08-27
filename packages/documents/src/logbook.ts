import type Database from 'better-sqlite3';
import { findOutliers } from './plausibility.ts';
import { parsePositionPair } from './position.ts';
import type { TableRow } from './table.ts';

export interface LogEntryRow {
  readonly id: string;
  readonly pageId: string;
  readonly seq: number;
  readonly date: string;
  readonly time: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly rawPosition: string | null;
  readonly placeName: string | null;
  readonly heading: string | null;
  readonly wind: string | null;
  readonly baro: number | null;
  readonly engineHours: number | null;
  readonly remark: string | null;
  readonly fixConfidence: 'transcribed' | 'reviewed' | 'uncertain';
  readonly remarkConfidence: 'transcribed' | 'reviewed' | 'uncertain';
}

/**
 * The Date column, as it is actually written — which is not one format.
 *
 * Observed by reading real pages, 2026-08-25:
 *
 *   p007  11.8.98 · 20-11-98 · 10-1-99          day, month, two-digit year
 *   p030  3/2/00 · 21/2/2000 · 23.2.00          any of . / - as separator, 2 or 4 digit year
 *   p024  4/12 0.00 · then 3.00 · 9.45 · 6:00   day/month with NO year, then TIME ONLY
 *   p052  8h00 · 18h30                          time only; the date sits in another column
 *
 * Two things follow, and getting either wrong empties the table.
 *
 * **The year is often absent.** A cell reading `4/12` is the 4th of December of
 * whatever year that page is in. The year comes from a fully-dated row elsewhere
 * on the same page.
 *
 * **The date is written once per day.** Every row after it carries only a time
 * and inherits the day above. This is the opposite of the transcription rule,
 * and deliberately so: the MODEL must never fill a blank cell, because it cannot
 * know what belongs there; the PARSER carries the last seen date forward,
 * because on paper that is what the blank means. One is a guess, the other is
 * the convention of the document.
 */
const FULL_DATE = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{1,4})/u;
/**
 * A day and month with the hour run straight into them: `25.1.9h40`.
 *
 * Page 29 wrote every line that way and the whole page landed in 2009 — an
 * Antigua to St Barth passage the boat made in 2001 — because the third group
 * read as a year. The `h` is what says it is an hour, and it has to be tried
 * before FULL_DATE, which would otherwise take the 9.
 */
const DAY_MONTH_HOUR = /^\s*(\d{1,2})[./-](\d{1,2})[./-]?\s*(\d{1,2})[h:](\d{2})\s*$/u;
const DAY_MONTH = /^\s*(\d{1,2})[./-](\d{1,2})(?![./-]?\d)/u;
const TIME = /(?:^|\s)(\d{1,2})[h:.](\d{2})\s*$/u;
/**
 * A cell with nothing in it but a time — no separate date token before it.
 *
 * A whole-cell `d.dd` (`4.12`, `3.00`, `9.45`) is read as a time, never as a
 * bare day/month date, even though the digits alone are ambiguous. That rests
 * on what the transcribed pages actually show: every dot-separated DATE
 * carries a year (`11.8.98`, `23.2.00`); the only bare day/month ever seen has
 * no dot in it (`4/12`, slash-separated). So here, dot means time. The price
 * of that rule is that a bare dot-separated day/month with no year — should
 * one turn up on a page not yet transcribed — would be misread as a time
 * instead of a date. Re-open this the day such a cell is found; until then
 * the corpus gives no other reading to prefer.
 */
const WHOLE_TIME = /^\d{1,2}[h:.]\d{2}$/u;

/**
 * Expands a written year into the voyage, which ran 1998 to 2002.
 *
 * `98` and `99` are 1900s; `00`, `01`, `02` are 2000s. Single digits appear too
 * — page 52 writes `2-6-2` for 2 June 2002 — so a bare `2` is 2002, not 2002 BC
 * and not 1902.
 */
/** The voyage. A date outside it did not happen aboard this boat. */
const FIRST_YEAR = 1998;
const LAST_YEAR = 2003;

function isVoyageDate(day: number, month: number, year: number): boolean {
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  return year >= FIRST_YEAR && year <= LAST_YEAR;
}

export function expandYear(raw: string): number {
  const n = Number(raw);
  if (raw.length === 4) return n;
  return n >= 90 ? 1900 + n : 2000 + n;
}

/** A time cell: `0.00`, `3.15`, `16:00`, `8h00`. */
function parseTime(raw: string): string | null {
  const m = TIME.exec(raw.trim());
  if (m === null) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${m[2] as string}`;
}

/**
 * The day written at the end of the remark column.
 *
 * On ten pages the Date cell holds nothing but a clock and the day is at the far
 * right of the remark, after the entry it belongs to: `Depart Cubagua -   18-6`,
 * `Départ Coche  22/8`, `moteur démarre   le 15-7`. Not reading it left 389
 * entries on 20 pages whose span ran past thirty days, and 399 on 26 dates
 * carrying ten entries or more — two fifths of the book collapsed onto a handful
 * of days, the Turks and Caicos passage among them.
 *
 * **A dash or a slash, never a point.** The book writes clock times and readings
 * with a point, and every dot-joined pair at the end of a remark is one of those
 * — `écouté à 6.15`, `après 7.1 FR. 5.8`, `12.40 : 14.10 41.00`. Every dash or
 * slash pair is a day: 35 of them across the book, and not one exception either
 * way. The separator is the whole guard, and it costs nothing to keep.
 *
 * **Only at the very end.** `Hugo nauséeux 21-3 et vomissements` carries a real
 * day and is not read, because reading it means trusting any dash-joined pair
 * anywhere in free prose. The end of the line is where the writer put the date.
 */
export function dayFromRemark(remark: string | null, year: number | null): string | null {
  if (remark === null || year === null) return null;
  const m = /(?:^|[\s\-–])(?:le\s+)?(\d{1,2})[/-](\d{1,2})\s*$/u.exec(remark);
  if (m === null) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (!isVoyageDate(day, month, year)) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface DateContext {
  /** The last full date resolved on this page, ISO. Carried into bare-time rows. */
  readonly lastDate: string | null;
  /** The year to use when a cell gives only a day and a month. */
  readonly year: number | null;
}

/**
 * Reads one Date cell against what the page has already established.
 *
 * Returns null only when the cell yields neither a date nor a time AND no date
 * has been established — that is a genuinely empty row, not an inherited one.
 */
export function parseLogDate(
  raw: string,
  context: DateContext = { lastDate: null, year: null },
): { date: string; time: string | null } | null {
  const text = raw.trim();
  const time = parseTime(text);

  // A cell entirely consumed by a time pattern IS a time, never a date: `15.10`
  // is 15h10 on page 30, not the 15th of October, even though 10 is a perfectly
  // valid month. This has to run before the day/month branch below, because the
  // two share separator characters and a two-digit second group — a month-range
  // check alone does not catch it (10, 12 and 05 are all valid months). It does
  // not fire on a combined cell like `5/12 3.15`: there the time trails a
  // separate date token, so the whole trimmed cell is longer than just the time.
  if (WHOLE_TIME.test(text)) {
    if (context.lastDate !== null) return { date: context.lastDate, time };
    return null;
  }

  const runOn = DAY_MONTH_HOUR.exec(text);
  if (runOn !== null && context.year !== null) {
    const day = Number(runOn[1]);
    const month = Number(runOn[2]);
    const hour = Number(runOn[3]);
    if (isVoyageDate(day, month, context.year) && hour <= 23) {
      return {
        date: `${context.year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        time: `${String(hour).padStart(2, '0')}:${runOn[4] as string}`,
      };
    }
  }

  const full = FULL_DATE.exec(text);
  if (full !== null) {
    const day = Number(full[1]);
    const month = Number(full[2]);
    const written = expandYear(full[3] as string);
    // One digit may confirm the year of the page it is written on; it may not
    // overrule it. Page 52 writes 2 June 2002 as `2-6-2` and means it. Page 27
    // is the Atlantic landfall at Guadeloupe, December 1999 into January 2000,
    // and its `4/1/2` read as 2002 dragged the sheet across three years. The day
    // and the month are not in doubt, so keep them and take the year from the
    // page — DAY_MONTH cannot be reached from here, its lookahead refusing a
    // cell that carries a third group at all.
    const year = (full[3] as string).length < 2 && context.year !== null
      ? context.year
      : written;
    // A date the calendar does not have is a misreading of the cell, not a day.
    // Page 5 stored 1998-18-10 and page 29 stored 2009-01-27 for a passage the
    // boat made in 2001 — a two-digit year misread by one digit lands eleven
    // years away, and nothing downstream would have noticed either.
    if (isVoyageDate(day, month, year)) {
      const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { date, time };
    }
  }

  const dayMonth = DAY_MONTH.exec(text);
  if (dayMonth !== null && context.year !== null) {
    const month = Number(dayMonth[2]);
    // A two-part cell is ambiguous: `3.00` and `9.45` parse as day.month just as
    // readily as they do as hour.minute, and on page 24 they ARE times, not
    // dates. A month outside 1-12 is the tell — reject it here and fall through
    // to the time-only / inherited-date handling below, rather than storing
    // `1999-00-03`.
    if (month >= 1 && month <= 12) {
      const date = `${context.year}-${String(month).padStart(2, '0')}-${String(Number(dayMonth[1])).padStart(2, '0')}`;
      return { date, time };
    }
  }

  // Nothing but a time, or a day/month with no year to place it in: inherit.
  if (context.lastDate !== null) return { date: context.lastDate, time };
  return null;
}

/**
 * The year this page is in, from any fully-dated row on it.
 *
 * A page covers days, occasionally weeks — never two years in practice, and if
 * it ever did, the fully-dated row nearest each bare `4/12` would be the honest
 * source. Taking the first is enough and is what the pages show.
 */
export function pageYear(rows: readonly TableRow[]): number | null {
  for (const row of rows) {
    if (row.date === null) continue;
    const text = row.date.trim();
    // `25.1.9h40` is the 25th at 9h40, and its third group is an hour. Page 29's
    // first date-shaped cell was exactly that, and reading the 9 as a year put
    // the whole page in 2009 — overriding the 2000 the model had read off it.
    if (DAY_MONTH_HOUR.test(text)) continue;
    const full = FULL_DATE.exec(text);
    if (full === null) continue;
    // One digit may be a year on the line that writes it — page 52 writes 2 June
    // 2002 as `2-6-2` — but it may not SET the year of a page. Page 27 is the
    // Atlantic landfall at Guadeloupe in December 1999 and carries one cell
    // reading `4/1/2`; that digit became 2002, this function adopted it because
    // 2002 is inside the voyage, and nineteen entries and a 354-day span
    // followed. A page's year is worth a firmer piece of evidence than a digit.
    if ((full[3] as string).length < 2) continue;
    const year = expandYear(full[3] as string);
    // A year outside the voyage is a misreading, and adopting it here would
    // spread that one bad cell over every other row on the page.
    if (year >= FIRST_YEAR && year <= LAST_YEAR) return year;
  }
  return null;
}

const ILLEGIBLE = /\[illisible/u;

/** A cell that carries nothing to read: absent, pure whitespace, or a lone `-`. */
function isBlank(cell: string | null): boolean {
  if (cell === null) return true;
  const trimmed = cell.trim();
  return trimmed === '' || trimmed === '-';
}

function rate(...cells: (string | null)[]): 'transcribed' | 'uncertain' {
  return cells.some((c) => c !== null && ILLEGIBLE.test(c)) ? 'uncertain' : 'transcribed';
}

/**
 * One ruled line becomes one entry, or nothing.
 *
 * Confidence is rated twice. The ruled columns are short and isolated between
 * rules; the remark is dense cursive running to the edge of the page. They will
 * not be read equally well, and a single figure would either understate the
 * dates the dating depends on or overstate the prose beside them.
 */
export function toLogEntry(
  row: TableRow,
  pageId: string,
  seq: number,
  context: DateContext = { lastDate: null, year: null },
): LogEntryRow | null {
  // A ruled blank carries nothing that could anchor it in time or space. This
  // check is independent of table.ts's own blank-cell handling, not merely a
  // repeat of it: without it, a row with nothing in it still inherits
  // `context.lastDate` below and manufactures an entry that was never on the
  // page. So `isBlank` treats an empty string, pure whitespace and a lone `-`
  // as blank on its own terms — the same values parseTableReply's cell()
  // normalises to null upstream — rather than assuming that normalisation ran.
  if (isBlank(row.date) && isBlank(row.position) && isBlank(row.remark)) return null;

  // The time may live in the Date cell (`4/12 0.00`) or in its own column
  // (`8h00`, page 52). Try the Date cell first, fall back to the time column.
  const text = row.date ?? row.time ?? '';

  // Three sources, in this order and for this reason: a date written on the
  // ruled line is the record itself; the model's dateISO is its reading of a day
  // written elsewhere on the page, which the parser cannot see; and the day
  // above is a convention of the document, right only when nothing contradicts
  // it. Page 47 needs the middle one — every ruled cell on it is a time, and
  // inheriting the day above would date a January line to the previous December.
  const written = parseLogDate(text, { lastDate: null, year: context.year });
  // Second, above dateISO and above the day above: the remark is on the ruled
  // line being read, while dateISO is the model's reading of something written
  // elsewhere on the page. Only consulted when the Date cell yields no day.
  const marked = written !== null ? null : dayFromRemark(row.remark, context.year);
  const parsed = written
    ?? (marked === null ? null : { date: marked, time: parseTime(text) })
    ?? (row.dateISO === null ? parseLogDate(text, context) : { date: row.dateISO, time: parseTime(text) });
  if (parsed === null) return null;

  const position = row.position === null ? null : parsePositionPair(row.position);
  const isCoordinate = position !== null;
  return {
    id: `${pageId}/${String(seq).padStart(3, '0')}`,
    pageId,
    seq,
    date: parsed.date,
    time: parsed.time ?? (row.time === null ? null : parseTime(row.time)),
    latitude: position?.lat ?? null,
    longitude: position?.lon ?? null,
    rawPosition: isCoordinate ? row.position : null,
    placeName: isCoordinate ? null : row.position,
    heading: row.heading,
    wind: row.wind,
    baro: row.baro,
    engineHours: row.engine,
    remark: row.remark,
    fixConfidence: rate(row.date, row.position),
    remarkConfidence: rate(row.remark),
  };
}

/**
 * One page's rows, in order, carrying the date forward.
 *
 * This is the entry point Task 11 uses. A single-row `toLogEntry` cannot do the
 * job: on a real page the date is written once and every row below it holds only
 * a time, so a row-at-a-time parser drops most of the logbook. Page 24 has 26
 * fixes and 2 fully-dated cells.
 */
export function toLogEntries(
  rows: readonly TableRow[],
  pageId: string,
  yearHint: number | null = null,
  seedDate: string | null = null,
): LogEntryRow[] {
  // A year written in the table itself wins: it is on the ruled line being read,
  // while the hint comes from elsewhere on the page and could belong to a pasted
  // ticket from another season.
  const year = pageYear(rows) ?? yearHint;
  const out: LogEntryRow[] = [];
  // Some pages carry no day at all — pages 25 and 49 fill the column with times
  // alone, because they continue the day the sheet before them opened. The day
  // above is the convention of the document, and it does not stop at the
  // binding. Any day written on this page overrides it on the line that writes it.
  let lastDate: string | null = seedDate;
  rows.forEach((row, i) => {
    const entry = toLogEntry(row, pageId, i + 1, { lastDate, year });
    if (entry === null) return;
    lastDate = entry.date;
    out.push(entry);
  });
  return rollPageYear(out);
}

/**
 * A sheet that crosses New Year.
 *
 * `pageYear` gives one year to a whole page, which is right until the page
 * itself rolls over: page 28 opens on 30 December and closes three weeks into
 * January, so its December rows took January's year and the page came out
 * spanning 361 days. Rows on a page are chronological, so a date stepping
 * BACKWARDS across a December-to-January boundary is the year turning.
 *
 * The roll is applied only if it leaves the whole page non-decreasing, and
 * withdrawn otherwise. Page 27 steps back across the same boundary and is not a
 * rollover — two of its cells are misread, and its own December tail proves it
 * never left 1999. Rolling its head would move three correct rows into 1998 and
 * still leave the page out of order. A correction that does not make the page
 * coherent is taken back, the same way an unreachable fix is.
 */
export function rollPageYear(entries: readonly LogEntryRow[]): LogEntryRow[] {
  const kept = [...entries];
  const turn = kept.findIndex((e, i) => {
    const next = kept[i + 1];
    return next !== undefined && e.date > next.date
      && e.date.slice(5, 7) === '12' && next.date.slice(5, 7) === '01';
  });
  if (turn === -1) return kept;

  const rolled = kept.map((e, i) => (i > turn ? e : {
    ...e, date: `${String(Number(e.date.slice(0, 4)) - 1)}${e.date.slice(4)}`,
  }));
  const coherent = rolled.every((e, i) => i === 0 || (rolled[i - 1] as LogEntryRow).date <= e.date);
  return coherent ? rolled : kept;
}

export function putLogEntry(db: Database.Database, row: LogEntryRow): void {
  db.prepare(
    `INSERT INTO log_entries(
       id, pageId, seq, date, time, latitude, longitude, rawPosition, placeName,
       heading, wind, baro, engineHours, remark, fixConfidence, remarkConfidence)
     VALUES (@id, @pageId, @seq, @date, @time, @latitude, @longitude, @rawPosition,
             @placeName, @heading, @wind, @baro, @engineHours, @remark,
             @fixConfidence, @remarkConfidence)
     ON CONFLICT(id) DO UPDATE SET
       seq = excluded.seq, date = excluded.date, time = excluded.time,
       latitude = excluded.latitude, longitude = excluded.longitude,
       rawPosition = excluded.rawPosition, placeName = excluded.placeName,
       heading = excluded.heading, wind = excluded.wind, baro = excluded.baro,
       engineHours = excluded.engineHours, remark = excluded.remark,
       fixConfidence = excluded.fixConfidence, remarkConfidence = excluded.remarkConfidence`,
  ).run(row);
}

/**
 * Denormalises a page's time and position span from its entries.
 *
 * "Which pages cover the arrival at Madeira" is the question a person asks when
 * building a project, and it should be one indexed range scan rather than an
 * aggregate over log_entries every time.
 */
export function refreshPageSpan(db: Database.Database, pageId: string): void {
  const rows = db.prepare(
    `SELECT date, time, latitude, longitude FROM log_entries
      WHERE pageId = ? ORDER BY date, coalesce(time, '00:00'), seq`,
  ).all(pageId) as { date: string; time: string | null; latitude: number | null; longitude: number | null }[];
  // A page whose entries have all gone — a re-transcription that read the page
  // as blank, or a correction that emptied it — must lose its span too. Leaving
  // the old values would keep the page answering "which pages cover the arrival
  // at Madeira" with fixes that are no longer on it, which is the same stale
  // span the delete-then-rewrite exists to prevent, at the limit case of zero.
  if (rows.length === 0) {
    db.prepare(
      `UPDATE pages SET startAt = NULL, endAt = NULL, startLat = NULL, startLon = NULL,
        endLat = NULL, endLon = NULL, spanSource = NULL WHERE id = ?`,
    ).run(pageId);
    return;
  }

  const stamp = (r: { date: string; time: string | null }): string =>
    r.time === null ? r.date : `${r.date}T${r.time}`;
  const located = rows.filter((r) => r.latitude !== null && r.longitude !== null);
  const first = rows[0] as (typeof rows)[number];
  const last = rows[rows.length - 1] as (typeof rows)[number];

  db.prepare(
    `UPDATE pages SET startAt = ?, endAt = ?, startLat = ?, startLon = ?, endLat = ?, endLon = ?,
      spanSource = 'entries' WHERE id = ?`,
  ).run(
    stamp(first), stamp(last),
    located[0]?.latitude ?? null, located[0]?.longitude ?? null,
    located[located.length - 1]?.latitude ?? null, located[located.length - 1]?.longitude ?? null,
    pageId,
  );
}

/**
 * Un-reads the positions that no boat could have sailed to.
 *
 * A whole-table pass, and it has to be: a fix is judged by the two around it,
 * and those live on other pages. `toLogEntry` sees one ruled line and can only
 * check that a position is well formed — `18.25 164.36` is perfectly well
 * formed, and it is in the Pacific.
 *
 * The row survives and so does the cell; only the reading of it is withdrawn.
 * The text goes back to `placeName`, which is where a Position cell nobody has
 * managed to read belongs, so the next parser to improve can try again.
 *
 * Reading order, not clock order: page ordinal then seq is the order the pen
 * went down the page, and it is the order the boat actually moved in. Sorting
 * by the parsed timestamp would let a mis-read day shuffle the track and then
 * convict the fixes for arriving out of sequence.
 */
export function dropOutlierFixes(db: Database.Database, documentId?: string): string[] {
  const rows = db.prepare(
    `SELECT l.id, l.date, l.time, l.latitude AS lat, l.longitude AS lon
       FROM log_entries l JOIN pages p ON p.id = l.pageId
      WHERE l.latitude IS NOT NULL
        AND (@documentId IS NULL OR p.documentId = @documentId)
      ORDER BY p.documentId, p.ordinal, l.seq`,
  ).all({ documentId: documentId ?? null }) as
    { id: string; date: string; time: string | null; lat: number; lon: number }[];

  // Noon for a line that carries no clock. It never convicts anything on its
  // own — two fixes an equal number of hours apart give zero elapsed time, and
  // findOutliers treats a leg of zero hours as no evidence.
  const outliers = findOutliers(rows.map((r) => ({
    id: r.id, at: `${r.date}T${r.time ?? '12:00'}:00Z`, lat: r.lat, lon: r.lon,
  })));

  const withdraw = db.prepare(
    `UPDATE log_entries
        SET latitude = NULL, longitude = NULL,
            placeName = coalesce(placeName, rawPosition), rawPosition = NULL
      WHERE id = ?`,
  );
  const run = db.transaction(() => { for (const id of outliers) withdraw.run(id); });
  run();
  return outliers;
}
