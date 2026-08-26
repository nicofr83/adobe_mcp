export const TABLE_PROMPT = `You are reading the ruled navigation table on a page
of a French ship's logbook, kept aboard a sailing boat between 1998 and 2003.

The image may be a SPREAD: free notes above a spiral binding, the ruled table
below. Read only the table. The image may also be ROTATED.

Report the table's own header row in the "columns" array, in the order it
appears on THIS page. The column order changes from page to page, so do not
assume one — read the headings.

One object per ruled line, keyed by those exact headings. Rules:

1. Leave an empty cell as an empty string. NEVER carry a value down from the row
   above, even when the writer clearly meant it to continue.
2. Transcribe positions exactly as written, including the hemisphere letter:
   "14.43.9N 43.56W". Do not convert them.
3. Transcribe dates and times exactly as written: "4/12/99 0:00", "11.8.98".
4. Where you cannot read a cell, write [illisible]. Never guess a digit.
5. If a line's DAY is written somewhere other than the date cell — in the
   remark, in a heading above the block — give that line a "dateISO" of
   "YYYY-MM-DD". Some pages fill the date column with times alone and write the
   day in the remarks. Omit dateISO when the day is not written anywhere you can
   see; do not compute it by counting days forward.
6. Many pages write only day and month in the ruled column. If the YEAR appears
   anywhere on the page — in the table, in the notes above it, on a pasted
   calendar page, ticket or sticker — report it as "year". Report it only if you
   can actually see it. If you cannot, use null: a wrong year is worse than none.

Reply with JSON and nothing else:

{"year": 1999,
 "columns": ["Date", "Vent", "Cap", "Baro", "Loc", "Moteur", "Position", "Remarques"],
 "rows": [{"Date": "4/12/99 0:00", "Vent": "E 7", "...": "..."}]}`;

export interface TableRow {
  readonly date: string | null;
  /**
   * The day this line belongs to, as the model read it off the page.
   *
   * Not a transcription: an inference the model can make and the parser cannot.
   * Page 47 fills its ruled Date column with times alone and writes the day
   * inside the remarks — "Départ Grande Anse d'Arlet (3/01/02)". Used only when
   * the ruled cell yields no date of its own.
   */
  readonly dateISO: string | null;
  readonly time: string | null;
  readonly heading: string | null;
  readonly wind: string | null;
  readonly baro: number | null;
  readonly engine: number | null;
  readonly position: string | null;
  readonly remark: string | null;
}

/** French headings to field names. `Loc` is the distance log; nothing reads it. */
const HEADERS: Record<string, keyof TableRow> = {
  date: 'date', heure: 'time', cap: 'heading', vent: 'wind',
  baro: 'baro', barometre: 'baro', moteur: 'engine',
  position: 'position', remarque: 'remark', remarques: 'remark',
};

export function normaliseHeader(header: string): keyof TableRow | null {
  const key = header
    .normalize('NFD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase()
    .trim();
  const exact = HEADERS[key];
  if (exact !== undefined) return exact;
  // Some pages merge the two into one ruled column — `Date Heure`, `Date/Heure`
  // — holding "9/7 13h20" on the first line of a day and "15h30" on the rest.
  // parseLogDate already reads both shapes, so the column is the date column.
  if (/^date\b/u.test(key)) return 'date';
  return null;
}

function unfence(reply: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/u.exec(reply);
  return (fenced?.[1] ?? reply).trim();
}

/**
 * Parses a numeric cell, never inventing a number from unreadable or
 * ambiguous input.
 *
 * `Number('')` is `0` in JavaScript, not `NaN`, so an `[illisible]` cell —
 * whose digits fully vanish once non-numeric characters are stripped — has
 * to be caught explicitly. Falling through to `Number.isFinite` would turn
 * the model's own "never guess a digit" into a fabricated reading of 0.
 *
 * The engine column is written `hours/tenths` in this logbook ("2904.1/112",
 * "3562/897"); the hours are the reading that matters and the tenths are a
 * sub-count, so a `/` splits the cell and only the part before it is parsed.
 * Stripping the slash and concatenating both sides would fabricate a number
 * that was never on the page (2904.1112 instead of 2904.1).
 */
const num = (v: string | null): number | null => {
  if (v === null) return null;
  const head = v.split('/')[0] ?? '';
  const stripped = head.replace(/[^\d.-]/gu, '');
  if (stripped.length === 0) return null;
  const n = Number(stripped);
  return Number.isFinite(n) ? n : null;
};

/**
 * Maps each row by its page's OWN header order.
 *
 * Page 7 heads the table `Date | Cap | Vent | Loc | Baro`; page 24 heads it
 * `Date | Vent | Cap | Baro | Loc`. Cap and Vent are swapped, and so are Baro
 * and Loc. A fixed column map would record a heading of 1016 and a barometer of
 * 273 without complaining, which is why the header travels with the reply.
 */
/** The voyage. A year outside it is a misreading, not a date. */
const FIRST_YEAR = 1998;
const LAST_YEAR = 2003;

/**
 * The year the page shows outside its ruled table, or null.
 *
 * Page 3 writes `9/7` and `10/7` and never writes a year in the table at all —
 * it is on the Expo'98 sticker pasted above the binding. Without it every row
 * on the page is undatable, and the page was silently read and thrown away.
 */
/** An ISO day inside the voyage, or null. A day outside it was read wrong. */
function voyageISO(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value.trim());
  if (m === null) return null;
  const year = Number(m[1]);
  if (year < FIRST_YEAR || year > LAST_YEAR) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return value.trim();
}

export function parseTableYear(reply: string): number | null {
  let raw: unknown;
  try {
    raw = JSON.parse(unfence(reply));
  } catch {
    return null;
  }
  const year = (raw as { year?: unknown }).year;
  if (typeof year !== 'number' || !Number.isInteger(year)) return null;
  return year >= FIRST_YEAR && year <= LAST_YEAR ? year : null;
}

export function parseTableReply(reply: string): TableRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(unfence(reply));
  } catch {
    throw new Error(`reply is not JSON: ${reply.slice(0, 120)}`);
  }
  const obj = raw as { columns?: unknown; rows?: unknown };
  if (!Array.isArray(obj.columns)) throw new Error('reply has no columns array');
  if (!Array.isArray(obj.rows)) throw new Error('reply has no rows array');

  const mapping = new Map<string, keyof TableRow>();
  for (const c of obj.columns.map(String)) {
    const field = normaliseHeader(c);
    if (field !== null) mapping.set(c, field);
  }

  // Every row is anchored in time by its date, directly or by inheriting the
  // line above. With no date column there is nothing to inherit from, so all
  // rows would be dropped downstream and the page recorded as read-and-empty —
  // paid for, silently lost, never retried. Fail while it can still be retried.
  if (obj.rows.length > 0 && ![...mapping.values()].includes('date')) {
    throw new Error(`reply has no date column: ${obj.columns.map(String).join(' | ')}`);
  }

  const out: TableRow[] = [];
  for (const [i, entry] of obj.rows.entries()) {
    // A malformed row must be reported, never silently absorbed into an
    // all-null row (which the ruled-blank check would then drop without a
    // trace) nor left to crash with an unwrapped TypeError naming no index.
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`reply row ${i} is not an object: ${JSON.stringify(entry)}`);
    }
    const r = entry as Record<string, unknown>;
    const cell = (field: keyof TableRow): string | null => {
      for (const [header, mapped] of mapping) {
        if (mapped !== field) continue;
        const v = r[header];
        if (typeof v !== 'string') continue;
        const t = v.trim();
        // An empty cell stays empty. Inheriting the row above is the one thing
        // the prompt forbids, and the parser must not undo that.
        if (t.length > 0 && t !== '-' && t !== '"') return t;
      }
      return null;
    };
    const row: TableRow = {
      dateISO: voyageISO(r['dateISO']),
      date: cell('date'), time: cell('time'), heading: cell('heading'),
      wind: cell('wind'), baro: num(cell('baro')), engine: num(cell('engine')),
      position: cell('position'), remark: cell('remark'),
    };
    // A ruled blank carries nothing that could anchor it in time or space.
    if (row.date === null && row.position === null && row.remark === null) continue;
    out.push(row);
  }
  return out;
}
