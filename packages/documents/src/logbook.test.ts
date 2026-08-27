import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage } from './store.ts';
import {
  dropOutlierFixes, pageYear, parseLogDate, putLogEntry, refreshPageSpan,
  rollPageYear, toLogEntries, toLogEntry,
} from './logbook.ts';
import type { LogEntryRow } from './logbook.ts';
import type { TableRow } from './table.ts';

const EMPTY: TableRow = {
  date: null, time: null, heading: null, wind: null,
  baro: null, engine: null, position: null, remark: null, dateISO: null,
};

const NO_CONTEXT = { lastDate: null, year: null };

describe('parseLogDate', () => {
  // Every literal here was read off a real logbook page. The Date column is not
  // one format; assuming it is empties the table.
  it('reads the separators the pages actually use', () => {
    expect(parseLogDate('11.8.98', NO_CONTEXT)).toEqual({ date: '1998-08-11', time: null });
    expect(parseLogDate('20-11-98', NO_CONTEXT)).toEqual({ date: '1998-11-20', time: null });
    expect(parseLogDate('3/2/00', NO_CONTEXT)).toEqual({ date: '2000-02-03', time: null });
    expect(parseLogDate('21/2/2000', NO_CONTEXT)).toEqual({ date: '2000-02-21', time: null });
  });

  it('reads a time written in the same cell, dotted or colonned or with an h', () => {
    expect(parseLogDate('4/12/99 0.00', NO_CONTEXT)).toEqual({ date: '1999-12-04', time: '00:00' });
    expect(parseLogDate('20-11-98 15h00', NO_CONTEXT)).toEqual({ date: '1998-11-20', time: '15:00' });
    expect(parseLogDate('3.3.2000 13:30', NO_CONTEXT)).toEqual({ date: '2000-03-03', time: '13:30' });
  });

  it('expands a written year into the voyage, which ran 1998-2002', () => {
    expect(parseLogDate('4/12/99', NO_CONTEXT)?.date).toBe('1999-12-04');
    expect(parseLogDate('4/12/02', NO_CONTEXT)?.date).toBe('2002-12-04');
    // Page 52 writes 2 June 2002 as `2-6-2`. A single digit is still a year.
    expect(parseLogDate('2-6-2', NO_CONTEXT)?.date).toBe('2002-06-02');
  });

  it('takes the year from the page when the cell gives only a day and a month', () => {
    // Page 24 writes `4/12` under a heading that establishes the year.
    expect(parseLogDate('4/12 0.00', { lastDate: null, year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '00:00' });
    expect(parseLogDate('1/3 13.00', { lastDate: null, year: 2000 }))
      .toEqual({ date: '2000-03-01', time: '13:00' });
  });

  it('inherits the day above for a time-only cell', () => {
    // THE common case: the date is written once per day and every row below it
    // carries only a time. Page 24 has 26 fixes and 2 fully-dated cells.
    expect(parseLogDate('3.00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '03:00' });
    expect(parseLogDate('16:00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '16:00' });
    expect(parseLogDate('8h30', { lastDate: '2002-05-30', year: 2002 }))
      .toEqual({ date: '2002-05-30', time: '08:30' });
  });

  it('returns null only when nothing has been established yet', () => {
    expect(parseLogDate('17:02', NO_CONTEXT)).toBeNull();
    expect(parseLogDate('', NO_CONTEXT)).toBeNull();
  });

  it('rejects an impossible hour rather than storing it', () => {
    expect(parseLogDate('25:00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: null });
  });

  it('reads a cell that is entirely a time as a time, even when its digits also look like a valid day and month', () => {
    // `15.10` is 15h10 on page 30, not the 15th of October. A month-range check
    // alone is not enough: 10, 12 and 05 are all valid months, so `15.10`,
    // `8.12` and `3.05` would misread as dates under that check alone, and
    // because the date carries forward, one such cell poisons every row below
    // it on the page.
    const ctx = { lastDate: '2000-03-01', year: 2000 };
    expect(parseLogDate('15.10', ctx)).toEqual({ date: '2000-03-01', time: '15:10' });
    expect(parseLogDate('8.12', ctx)).toEqual({ date: '2000-03-01', time: '08:12' });
    expect(parseLogDate('3.05', ctx)).toEqual({ date: '2000-03-01', time: '03:05' });
  });

  it('reads a bare dot-separated day/month as a time, never a date, because no dot date on these pages lacks a year', () => {
    // `4.12` looks exactly like a day/month, but every dot-separated DATE
    // observed in this corpus carries a year (`11.8.98`, `23.2.00`), and the
    // only bare day/month observed is slash-separated (`4/12`). See the
    // comment above WHOLE_TIME for the rule this reading rests on.
    expect(parseLogDate('4.12', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '04:12' });
  });

  it('keeps the date, not just the time, when a time trails a day/month token in the same cell', () => {
    // The whole-cell time check above must not swallow these: here the time
    // sits after a separate date token, so the cell as a whole is longer than
    // just a time, and the date it carries must survive.
    expect(parseLogDate('5/12 3.15', { lastDate: null, year: 1999 }))
      .toEqual({ date: '1999-12-05', time: '03:15' });
    expect(parseLogDate('1/3 13.00', { lastDate: null, year: 2000 }))
      .toEqual({ date: '2000-03-01', time: '13:00' });
  });

  it('reads a day/month cell with no time and no year established from context', () => {
    expect(parseLogDate('4/12', { lastDate: null, year: 1999 }))
      .toEqual({ date: '1999-12-04', time: null });
  });

  it('rejects an out-of-range month reached through a slash or dash bare day/month, not just the dotted route', () => {
    // WHOLE_TIME only matches h/:/. separators, so `5/13` and `5-13` reach the
    // month-range guard directly instead of being intercepted as a time first.
    // Confirmed by mutation: dropping `month <= 12` from that guard turns
    // exactly this test red while the rest of the suite stays green.
    expect(parseLogDate('5/13', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: null });
    expect(parseLogDate('5-13', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: null });
  });
});

describe('pageYear', () => {
  const row = (date: string | null): TableRow => ({ ...EMPTY, date });

  it('finds the year from the first fully-dated row', () => {
    expect(pageYear([row('4/12'), row('5/12/99'), row('6/12')])).toBe(1999);
  });

  it('returns null when no row on the page carries a year', () => {
    expect(pageYear([row('4/12'), row('3.00')])).toBeNull();
  });
});

describe('toLogEntries', () => {
  it('carries the date forward across a real page shape', () => {
    // Page 24 in miniature: one dated row, then bare times, then the next day.
    const rows: TableRow[] = [
      { ...EMPTY, date: '4/12/99 0.00', position: '14.25N 41.55W' },
      { ...EMPTY, date: '3.00', position: '14.28N 42.11W' },
      { ...EMPTY, date: '9.45', position: '14.33N 42.48.9W' },
      { ...EMPTY, date: '5/12 3.15', position: '14.54N 44.33W' },
      { ...EMPTY, date: '6:00', position: '14.57N 44.50W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries.map((e) => `${e.date} ${e.time}`)).toEqual([
      '1999-12-04 00:00', '1999-12-04 03:00', '1999-12-04 09:45',
      '1999-12-05 03:15', '1999-12-05 06:00',
    ]);
  });

  it('numbers entries by their row position, so a dropped row leaves no gap in meaning', () => {
    const rows: TableRow[] = [
      { ...EMPTY, date: '4/12/99 0.00', position: '14.25N 41.55W' },
      { ...EMPTY },
      { ...EMPTY, date: '3.00', position: '14.28N 42.11W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.seq)).toEqual([1, 3]);
  });

  it('drops leading rows that establish nothing, without poisoning what follows', () => {
    const rows: TableRow[] = [
      { ...EMPTY, date: '3.00', remark: 'avant toute date' },
      { ...EMPTY, date: '4/12/99 6.00', position: '14.25N 41.55W' },
      { ...EMPTY, date: '9.45', position: '14.28N 42.11W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries.map((e) => e.date)).toEqual(['1999-12-04', '1999-12-04']);
  });

  it('does not let a bare time whose digits look like a valid day/month poison the rows below it', () => {
    const rows: TableRow[] = [
      { ...EMPTY, date: '4/12/99 0.00', position: '14.25N 41.55W' },
      { ...EMPTY, date: '15.10', position: '14.30N 42.00W' },
      { ...EMPTY, date: '9.45', position: '14.33N 42.48.9W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries.map((e) => e.date)).toEqual(['1999-12-04', '1999-12-04', '1999-12-04']);
  });
});

describe('toLogEntry', () => {
  it('splits a coordinate cell into decimal degrees and keeps the original', () => {
    const row: TableRow = { ...EMPTY, date: '4/12/99 0:00', position: '14.25N 41.55W', remark: 'Nuit belle' };
    const entry = toLogEntry(row, 'logbook/p024', 1);
    expect(entry).toMatchObject({
      id: 'logbook/p024/001', date: '1999-12-04', time: '00:00',
      rawPosition: '14.25N 41.55W', placeName: null,
    });
    expect(entry?.latitude).toBeCloseTo(14 + 25 / 60, 6);
    expect(entry?.longitude).toBeCloseTo(-(41 + 55 / 60), 6);
  });

  it('files a place name as a place name, with no coordinates', () => {
    const row: TableRow = { ...EMPTY, date: '11.8.98', position: 'N Alcantara' };
    const entry = toLogEntry(row, 'logbook/p007', 1);
    expect(entry).toMatchObject({ placeName: 'N Alcantara', latitude: null, longitude: null });
  });

  it('marks a cell the model could not read as uncertain', () => {
    const row: TableRow = { ...EMPTY, date: '4/12/99', position: '[illisible]', remark: 'ok' };
    expect(toLogEntry(row, 'logbook/p024', 2)?.fixConfidence).toBe('uncertain');
  });

  it('rates the fix and the remark separately', () => {
    // The ruled columns are short and printed between rules; the remark is dense
    // cursive to the edge of the page. One figure covering both would either
    // understate the dates or overstate the prose.
    const row: TableRow = {
      ...EMPTY, date: '4/12/99 0:00', position: '14.25N 41.55W',
      remark: 'Nuit belle [illisible:2mots] étoilée',
    };
    const entry = toLogEntry(row, 'logbook/p024', 1);
    expect(entry?.fixConfidence).toBe('transcribed');
    expect(entry?.remarkConfidence).toBe('uncertain');
  });

  it('returns null for a row with no date at all', () => {
    expect(toLogEntry({ ...EMPTY, remark: 'x' }, 'logbook/p024', 1)).toBeNull();
  });

  it('treats a cell of pure whitespace or a lone dash as blank, not as content to anchor an entry on', () => {
    // parseTableReply's cell() already normalises '', whitespace, '-' and '"'
    // to null, so these never reach toLogEntry through the real pipeline
    // today — but the guard above claims independence from that upstream
    // normalisation, and must actually hold if called directly. A context
    // with no lastDate would pass either way, because parseLogDate itself
    // returns null with nothing to inherit; the real exposure needs a date
    // already established, the same shape a mid-page row sees.
    const ctx = { lastDate: '1999-12-04', year: 1999 };
    expect(toLogEntry({ ...EMPTY, date: '   ' }, 'logbook/p024', 1, ctx)).toBeNull();
    expect(toLogEntry({ ...EMPTY, date: '-' }, 'logbook/p024', 1, ctx)).toBeNull();
    expect(toLogEntry({ ...EMPTY, position: '-', remark: '  ' }, 'logbook/p024', 1, ctx)).toBeNull();
  });
});

describe('toLogEntries', () => {
  it('rolls a page that crosses New Year, so December keeps its own year', () => {
    // Page 28's shape: pageYear reads 2000 off `5/1/00`, and without the roll it
    // stamps 2000 on the two December rows the sheet opens with.
    const rows: TableRow[] = [
      { ...EMPTY, date: '30/12', remark: 'Depart St Louis' },
      { ...EMPTY, date: '31/12', remark: 'Mouillage au Bourg des Saintes' },
      { ...EMPTY, date: '5/1/00', remark: 'depart mouillage Ilet au cabri' },
    ];
    expect(toLogEntries(rows, 'logbook/p028').map((e) => e.date))
      .toEqual(['1999-12-30', '1999-12-31', '2000-01-05']);
  });
});

describe('rollPageYear', () => {
  const page = (...dates: string[]): LogEntryRow[] => dates.map((date, i) => ({
    id: `logbook/p028/${String(i + 1).padStart(3, '0')}`, pageId: 'logbook/p028', seq: i + 1,
    date, time: null, latitude: null, longitude: null, rawPosition: null, placeName: null,
    heading: null, wind: null, baro: null, engineHours: null, remark: null,
    fixConfidence: 'transcribed' as const, remarkConfidence: 'transcribed' as const,
  }));

  it('rolls the December head back a year when the sheet crosses New Year', () => {
    // Page 28 opens on 30 December and closes three weeks into January. pageYear
    // read 2000 off `5/1/00` and gave it to the December rows too.
    const out = rollPageYear(page('2000-12-30', '2000-12-31', '2000-01-05', '2000-01-20'));
    expect(out.map((e) => e.date))
      .toEqual(['1999-12-30', '1999-12-31', '2000-01-05', '2000-01-20']);
  });

  it('leaves a page alone when the roll would not make it coherent', () => {
    // Page 27's shape. It steps back across the same boundary, but two of its
    // cells are misread rather than the year having rolled — its December tail
    // proves it never left 1999. Rolling the head would move three correct rows
    // into 1998 and still leave the page out of order.
    const dates = ['1999-12-19', '1999-01-14', '1999-01-04', '1999-12-21'];
    expect(rollPageYear(page(...dates)).map((e) => e.date)).toEqual(dates);
  });

  it('leaves a page alone when both years are already written on it', () => {
    const dates = ['2001-12-23', '2002-01-03', '2002-02-26'];
    expect(rollPageYear(page(...dates)).map((e) => e.date)).toEqual(dates);
  });

  it('does not treat any backwards step as a rollover', () => {
    // Only December into January is the turn of a year. A step back inside a
    // year is a misread cell, and inventing a year for it would hide that.
    const dates = ['2000-05-10', '2000-04-02'];
    expect(rollPageYear(page(...dates)).map((e) => e.date)).toEqual(dates);
  });
});

describe('refreshPageSpan', () => {
  it('fills the page span from its entries, first and last by time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbook-test-'));
    try {
      const db = openDocumentStore(path.join(dir, 'documents.db'));
      putDocument(db, {
        id: 'logbook', kind: 'handwritten', title: 'x', author: null,
        sourcePath: 'x.pdf', pageCount: 1, sha256: 'a',
      });
      putPage(db, {
        id: 'logbook/p024', documentId: 'logbook', ordinal: 24,
        imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
      });
      for (const [seq, date, time, lat, lon] of [
        [1, '1999-12-04', '00:00', 14.4, -41.9],
        [2, '1999-12-06', '16:59', 15.4, -48.4],
      ] as const) {
        putLogEntry(db, {
          id: `logbook/p024/${String(seq).padStart(3, '0')}`, pageId: 'logbook/p024',
          seq, date, time, latitude: lat, longitude: lon, rawPosition: null,
          placeName: null, heading: null, wind: null, baro: null, engineHours: null,
          remark: null, fixConfidence: 'transcribed', remarkConfidence: 'transcribed',
        });
      }
      refreshPageSpan(db, 'logbook/p024');
      const row = db.prepare(
        'SELECT startAt, endAt, startLat, endLon, spanSource FROM pages WHERE id = ?',
      ).get('logbook/p024') as Record<string, unknown>;
      // Says where the span came from, the same way a prose page does. Without
      // it a logbook page that a prose pass had once touched keeps claiming its
      // span was carried from the sheet before.
      expect(row['spanSource']).toBe('entries');
      expect(row['startAt']).toBe('1999-12-04T00:00');
      expect(row['endAt']).toBe('1999-12-06T16:59');
      expect(row['startLat']).toBeCloseTo(14.4, 6);
      expect(row['endLon']).toBeCloseTo(-48.4, 6);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('clears the span when a re-read leaves the page with no entries at all', () => {
    // The limit case of the shrinking re-run: not fewer fixes, none. Without
    // this the page keeps answering range queries with the span of fixes that
    // have just been deleted from it.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbook-test-'));
    try {
      const db = openDocumentStore(path.join(dir, 'documents.db'));
      putDocument(db, {
        id: 'logbook', kind: 'handwritten', title: 'x', author: null,
        sourcePath: 'x.pdf', pageCount: 1, sha256: 'a',
      });
      putPage(db, {
        id: 'logbook/p024', documentId: 'logbook', ordinal: 24,
        imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
      });
      putLogEntry(db, {
        id: 'logbook/p024/001', pageId: 'logbook/p024', seq: 1,
        date: '1999-12-04', time: '00:00', latitude: 14.4, longitude: -41.9,
        rawPosition: null, placeName: null, heading: null, wind: null, baro: null,
        engineHours: null, remark: null,
        fixConfidence: 'transcribed', remarkConfidence: 'transcribed',
      });
      refreshPageSpan(db, 'logbook/p024');

      db.prepare('DELETE FROM log_entries WHERE pageId = ?').run('logbook/p024');
      refreshPageSpan(db, 'logbook/p024');

      const row = db.prepare('SELECT startAt, endAt, startLat, endLon FROM pages WHERE id = ?')
        .get('logbook/p024') as Record<string, unknown>;
      expect(row['startAt']).toBeNull();
      expect(row['endAt']).toBeNull();
      expect(row['startLat']).toBeNull();
      expect(row['endLon']).toBeNull();
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('toLogEntries, on a page that never writes its year', () => {
  const rows: TableRow[] = [
    { ...EMPTY, date: '9/7 13h20', heading: 'W', wind: 'NW 4', baro: 1020, engine: 2536.1,
      position: 'Port Alcantara.', remark: 'Départ Lisbonne - Ecluse.' },
    { ...EMPTY, date: '15h30', heading: 'E', wind: 'NW 25', baro: 1018, engine: 2537,
      position: '5 mls Sud vaisselles', remark: '6 tours genois + 1 ris' },
  ];

  it('drops every row when nothing supplies the year', () => {
    // Not a regression to fix in place: with no year there is no date, and
    // inventing one would be worse than dropping the row.
    expect(toLogEntries(rows, 'logbook/p003')).toHaveLength(0);
  });

  it('dates the page from a year read elsewhere on it', () => {
    const entries = toLogEntries(rows, 'logbook/p003', 1998);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.date).toBe('1998-07-09');
    expect(entries[1]?.date).toBe('1998-07-09');
  });

  it('prefers a year written in the table itself over the hint', () => {
    const dated = [{ ...rows[0]!, date: '9/7/99 13h20' }];
    expect(toLogEntries(dated, 'logbook/p003', 1998)[0]?.date).toBe('1999-07-09');
  });
});

describe('parseLogDate, on a cell it should refuse', () => {
  const CONTEXT = { lastDate: '1998-08-16', year: 1998 };

  it('refuses a month that does not exist, rather than storing it', () => {
    // Page 5 stored 1998-18-10. A date with an 18th month is not a date, and a
    // row that carries one is a misreading of the cell, not a record of a day.
    expect(parseLogDate('10.18.98', { lastDate: null, year: null })).toBeNull();
  });

  it('refuses a day that does not exist', () => {
    expect(parseLogDate('45.8.98', { lastDate: null, year: null })).toBeNull();
  });

  it('refuses a year outside the voyage', () => {
    // Page 29 stored 2009-01-27 for a passage between Antigua and St Barth. The
    // boat was there in 2001. A two-digit year misread by one digit lands
    // eleven years away, and nothing downstream would notice.
    expect(parseLogDate('27.1.09', { lastDate: null, year: null })).toBeNull();
    expect(parseLogDate('2.11.04', { lastDate: null, year: null })).toBeNull();
  });

  it('inherits the day above rather than dropping a row it cannot date', () => {
    // The row still holds a position and a remark. Only its date was unreadable.
    expect(parseLogDate('10.18.98', CONTEXT)).toEqual({ date: '1998-08-16', time: null });
  });

  it('still reads the dates the logbook actually writes', () => {
    expect(parseLogDate('11.8.98', { lastDate: null, year: null }))
      .toEqual({ date: '1998-08-11', time: null });
    expect(parseLogDate('21/2/2000', { lastDate: null, year: null }))
      .toEqual({ date: '2000-02-21', time: null });
    expect(parseLogDate('2-6-2', { lastDate: null, year: null }))
      .toEqual({ date: '2002-06-02', time: null });
  });
});

describe('toLogEntries, on rows the Date column cannot date', () => {
  const row = (over: Record<string, unknown>): TableRow => ({
    date: null, time: null, heading: null, wind: null, baro: null, engine: null,
    position: null, remark: null, dateISO: null, ...over,
  } as TableRow);

  it('falls back to the day the model read elsewhere on the page', () => {
    const entries = toLogEntries([
      row({ date: '11h45', remark: 'Départ Le Marin (23/12)', dateISO: '2001-12-23' }),
      row({ date: '15.10', position: "Anse d'Arlet", dateISO: '2002-01-03' }),
    ], 'logbook/p047');
    expect(entries.map((e) => e.date)).toEqual(['2001-12-23', '2002-01-03']);
    expect(entries[0]?.time).toBe('11:45');
  });

  it('prefers the date written in the ruled column over the model reading', () => {
    const entries = toLogEntries([row({ date: '3/01/02', dateISO: '2002-06-30' })], 'logbook/p047');
    expect(entries[0]?.date).toBe('2002-01-03');
  });
});

describe('parseLogDate, on a cell that runs the time into the date', () => {
  it('reads 25.1.9h40 as the 25th of January at 9h40, not the year 2009', () => {
    // Page 29 wrote it that way and the whole page landed in 2009 — an Antigua
    // to St Barth passage the boat made in 2001. The third group is an hour, and
    // the h is what says so.
    expect(parseLogDate('25.1.9h40', { lastDate: null, year: 2001 }))
      .toEqual({ date: '2001-01-25', time: '09:40' });
  });

  it('reads the same shape with a colon', () => {
    expect(parseLogDate('3/2 14:30', { lastDate: null, year: 2000 }))
      .toEqual({ date: '2000-02-03', time: '14:30' });
  });

  it('still reads a real two-digit year that is not an hour', () => {
    expect(parseLogDate('25.1.01', { lastDate: null, year: null }))
      .toEqual({ date: '2001-01-25', time: null });
  });
});

describe('pageYear', () => {
  const row = (date: string): TableRow => ({ ...EMPTY, date });

  it('ignores a cell whose third group is an hour, not a year', () => {
    // Page 29: the first date-shaped cell on it is `25.1.9h40`, and reading the
    // 9 as a year put the whole page in 2009 — overriding the 2000 the model had
    // read off the page itself.
    expect(pageYear([row('25.1.9h40'), row('28.1.2000')])).toBe(2000);
  });

  it('refuses a year outside the voyage rather than adopting it', () => {
    expect(pageYear([row('25.1.09')])).toBeNull();
  });
});

describe('dropOutlierFixes', () => {
  it('gives back the cell as a place name when the fix it held cannot be sailed to', () => {
    // `18.25 164.36` reads as 18°25'N 164°36'W, the Pacific, an hour after and
    // an hour before two Caribbean anchorages. The row stays and the cell stays
    // — it is still what the page says — but it goes back to being text nobody
    // has managed to read, which is honest, rather than a position.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outlier-test-'));
    try {
      const db = openDocumentStore(path.join(dir, 'documents.db'));
      putDocument(db, {
        id: 'logbook', kind: 'handwritten', title: 'x', author: null,
        sourcePath: 'x.pdf', pageCount: 1, sha256: 'a',
      });
      putPage(db, {
        id: 'logbook/p048', documentId: 'logbook', ordinal: 48,
        imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
      });
      for (const [seq, time, lat, lon, raw] of [
        [1, '17:00', 18.40, -64.55, '18.24N 64.33W'],
        [2, '18:00', 18.42, -164.60, '18.25 164.36'],
        [3, '19:00', 18.45, -64.50, '18.27N 64.30W'],
      ] as const) {
        putLogEntry(db, {
          id: `logbook/p048/${String(seq).padStart(3, '0')}`, pageId: 'logbook/p048',
          seq, date: '2002-03-12', time, latitude: lat, longitude: lon,
          rawPosition: raw, placeName: null, heading: null, wind: null, baro: null,
          engineHours: null, remark: null,
          fixConfidence: 'transcribed', remarkConfidence: 'transcribed',
        });
      }

      expect(dropOutlierFixes(db)).toEqual(['logbook/p048/002']);
      const row = db.prepare(
        'SELECT latitude, longitude, rawPosition, placeName FROM log_entries WHERE id = ?',
      ).get('logbook/p048/002') as Record<string, unknown>;
      expect(row).toEqual({
        latitude: null, longitude: null, rawPosition: null, placeName: '18.25 164.36',
      });
      // The two it was judged against keep theirs.
      expect(db.prepare('SELECT count(*) n FROM log_entries WHERE latitude IS NOT NULL').get())
        .toEqual({ n: 2 });
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the day written at the end of the remark', () => {
  // 389 entries sat on 20 pages whose span ran past 30 days, and 399 on 26 dates
  // carrying ten entries or more — two fifths of the book collapsed onto a
  // handful of days. The day is there, at the end of the remark column, where
  // the parser was not looking: `Depart Cubagua -   18-6`.
  const ctx = { lastDate: '2001-06-15', year: 2001 };

  it('reads a day and month joined by a dash', () => {
    expect(toLogEntry({ ...EMPTY, date: '9.45', remark: 'Depart Cubagua -   18-6' },
      'logbook/p042', 3, ctx)?.date).toBe('2001-06-18');
  });

  it('reads a day and month joined by a slash', () => {
    expect(toLogEntry({ ...EMPTY, date: '7.30', remark: 'Depart Cubagua  7/8' },
      'logbook/p043', 3, ctx)?.date).toBe('2001-08-07');
  });

  it('reads the day the writer introduced with `le`', () => {
    expect(toLogEntry({ ...EMPTY, date: '11/45', remark: 'Depart Cumanagoto - moteur démarre   le 15-7' },
      'logbook/p042', 15, ctx)?.date).toBe('2001-07-15');
  });

  it('refuses a pair joined by a point, which is a time or a measurement', () => {
    // The book writes clock times and readings with a point and days with a
    // dash or a slash. Every dot-joined pair at the end of a remark is one of
    // those — `écouté à 6.15`, `après 7.1 FR. 5.8`, `12.40 : 14.10 41.00` —
    // and every dash or slash pair is a day. 35 real markers, no exception.
    expect(toLogEntry({ ...EMPTY, date: '5.45', remark: 'PAN PAN de Disney Magic - écouté à 6.15' },
      'logbook/p049', 3, ctx)?.date).toBe('2001-06-15');
    expect(toLogEntry({ ...EMPTY, date: '10.45', remark: 'Départ Anse Arlet, après 7.1 FR. 5.8' },
      'logbook/p035', 11, ctx)?.date).toBe('2001-06-15');
  });

  it('refuses a month the calendar does not have', () => {
    // `13-13` is on page 49, and it is not a day of the thirteenth month.
    expect(toLogEntry({ ...EMPTY, date: '16:30', remark: 'Douche sur le jupe. temps superbe   13-13' },
      'logbook/p049', 1, ctx)?.date).toBe('2001-06-15');
  });

  it('reads only a marker at the very end, not a figure inside the sentence', () => {
    // `Hugo nauséeux 21-3 et vomissements` carries a real day, and reading it
    // would mean trusting any dash-joined pair anywhere in free prose. The end
    // of the line is where the writer put the date, and where it stays legible.
    expect(toLogEntry({ ...EMPTY, date: '8.20', remark: 'Départ Six hill Cap - Hugo nauséeux 21-3 et vomissements.' },
      'logbook/p049', 11, ctx)?.date).toBe('2001-06-15');
  });

  it('lets the day the cell writes win over the one the remark ends with', () => {
    expect(toLogEntry({ ...EMPTY, date: '18/1 12.00', remark: 'Depart Pierre Carenel  2-7' },
      'logbook/p042', 13, ctx)?.date).toBe('2001-01-18');
  });

  it('carries the marker forward to the lines below it', () => {
    const rows = [
      { ...EMPTY, date: '9.45', remark: 'Depart Cubagua -   18-6' },
      { ...EMPTY, date: '14h53', remark: 'Arrivée Porlamar. Margarita' },
      { ...EMPTY, date: '7h30', remark: 'Depart Porlamar. Margarita   21-6' },
    ];
    expect(toLogEntries(rows, 'logbook/p042', 2001, '2001-06-15').map((e) => e.date))
      .toEqual(['2001-06-18', '2001-06-18', '2001-06-21']);
  });
});

describe('a year written with a single digit', () => {
  // Page 27 is the Atlantic landfall at Guadeloupe — J18, "Terre ! vue par
  // Hugo", arrival at Marie-Galante — and it happened in December 1999. One
  // cell reads `4/1/2`, whose third group expandYear turned into 2002, and
  // pageYear adopted it because 2002 is inside the voyage. Nineteen entries and
  // a page spanning 354 days followed from that one digit.
  it('does not set the year of the page', () => {
    expect(pageYear([
      { ...EMPTY, date: '19/12' },
      { ...EMPTY, date: '4/1/2\n11:00' },
    ])).toBeNull();
  });

  it('still reads two digits, which are unambiguous', () => {
    expect(pageYear([{ ...EMPTY, date: '5/11/99' }])).toBe(1999);
    expect(pageYear([{ ...EMPTY, date: '4/1/02' }])).toBe(2002);
  });

  it('is still read as a year on the line that writes it', () => {
    // Page 52 writes 2 June 2002 as `2-6-2`, and that is a real date. The digit
    // is evidence about its own line and not about the sheet it sits on.
    expect(parseLogDate('2-6-2', NO_CONTEXT)?.date).toBe('2002-06-02');
  });
});

describe('a single-digit year against the year of its page', () => {
  it('is honoured when it agrees with the page', () => {
    // Page 52 is in 2002 and writes 2 June as `2-6-2`.
    expect(parseLogDate('2-6-2', { lastDate: null, year: 2002 })?.date).toBe('2002-06-02');
  });

  it('is ignored when it contradicts the page, and the day and month are kept', () => {
    // Page 27 is the Atlantic landfall at Guadeloupe, December 1999 into
    // January 2000, and one cell reads `4/1/2`. Read as 2002 it dragged the
    // sheet across three years. One digit may confirm a year; it may not
    // overrule the page it is written on.
    expect(parseLogDate('4/1/2 11:00', { lastDate: '1999-12-19', year: 1999 }))
      .toEqual({ date: '1999-01-04', time: '11:00' });
  });

  it('is still read when the page has no year of its own', () => {
    expect(parseLogDate('2-6-2', NO_CONTEXT)?.date).toBe('2002-06-02');
  });
});
