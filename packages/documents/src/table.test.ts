import { describe, expect, it } from 'vitest';
import { TABLE_PROMPT, normaliseHeader, parseTableReply, parseTableYear } from './table.ts';

describe('TABLE_PROMPT', () => {
  it('asks for the header row, because column order changes between pages', () => {
    // Page 7 heads Date|Cap|Vent|Loc|Baro; page 24 heads Date|Vent|Cap|Baro|Loc.
    // A fixed column map would record a heading of 1016 without complaining.
    expect(TABLE_PROMPT.toLowerCase()).toContain('header');
    expect(TABLE_PROMPT).toContain('columns');
  });

  it('forbids carrying a blank cell down from the row above', () => {
    expect(TABLE_PROMPT.toLowerCase()).toContain('empty');
  });
});

describe('normaliseHeader', () => {
  it('maps the French headings the logbook uses', () => {
    expect(normaliseHeader('Date')).toBe('date');
    expect(normaliseHeader('Cap')).toBe('heading');
    expect(normaliseHeader('Vent')).toBe('wind');
    expect(normaliseHeader('Baro')).toBe('baro');
    expect(normaliseHeader('Moteur')).toBe('engine');
    expect(normaliseHeader('Position')).toBe('position');
    expect(normaliseHeader('Remarques')).toBe('remark');
  });

  it('is insensitive to case, accents and spacing', () => {
    expect(normaliseHeader('  REMARQUE ')).toBe('remark');
  });

  it('reads a merged date-and-time heading as the date column', () => {
    // Page 3 heads its table `Date Heure`, one column holding "9/7 13h20" and
    // then "15h30" alone. Page 24 heads it plainly `Date`. Left unmapped, every
    // row on page 3 came back dateless and all 20 of them were dropped.
    expect(normaliseHeader('Date Heure')).toBe('date');
    expect(normaliseHeader('Date/Heure')).toBe('date');
    expect(normaliseHeader('Date - heure')).toBe('date');
    expect(normaliseHeader('Moteur ')).toBe('engine');
  });

  it('returns null for a column it does not know, rather than mapping it wrongly', () => {
    // `Loc` is the log reading, a distance counter. Nothing consumes it, and
    // silently aliasing it onto another field would corrupt that field.
    expect(normaliseHeader('Loc')).toBeNull();
    expect(normaliseHeader('Quelque chose')).toBeNull();
  });
});

describe('parseTableReply', () => {
  it('reads rows keyed by header name, whatever the column order was', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Vent', 'Cap', 'Baro', 'Loc', 'Moteur', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Vent: 'E 7', Cap: '273', Baro: '1016.1', Loc: '9245',
          Moteur: '2904.1', Position: '14.25N 41.55W', Remarques: 'Nuit belle et étoilée' },
      ],
    });
    expect(parseTableReply(reply)).toEqual([{
      dateISO: null,
      date: '4/12/99 0:00', time: null, heading: '273', wind: 'E 7',
      baro: 1016.1, engine: 2904.1, position: '14.25N 41.55W',
      remark: 'Nuit belle et étoilée',
    }]);
  });

  it('survives the reversed order of the other page shape', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Cap', 'Vent', 'Loc', 'Baro', 'Moteur', 'Position', 'Remarques'],
      rows: [
        { Date: '11.8.98', Cap: '', Vent: 'SW E', Loc: '-', Baro: '1028',
          Moteur: '2616', Position: 'N Alcantara', Remarques: 'Sortie Alcantara' },
      ],
    });
    const rows = parseTableReply(reply);
    expect(rows[0]).toMatchObject({ wind: 'SW E', baro: 1028, position: 'N Alcantara' });
    expect(rows[0]?.heading).toBeNull();
  });

  it('leaves an empty cell empty rather than inheriting the row above', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W', Remarques: 'a' },
        { Date: '', Position: '14.28N 42.11W', Remarques: 'b' },
      ],
    });
    expect(parseTableReply(reply)[1]?.date).toBeNull();
  });

  it('drops a row with neither a date nor a position, which is a ruled blank', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [{ Date: '', Position: '', Remarques: '' }],
    });
    expect(parseTableReply(reply)).toEqual([]);
  });

  it('throws when the reply has no columns array, rather than guessing an order', () => {
    expect(() => parseTableReply(JSON.stringify({ rows: [] }))).toThrow(/columns/u);
  });

  it('does not turn an [illisible] cell into the number 0', () => {
    // Number('') is 0 in JavaScript, not NaN — an unreadable cell must be
    // caught explicitly, or the model's own "never guess a digit" gets undone.
    const reply = JSON.stringify({
      columns: ['Date', 'Baro', 'Position'],
      rows: [{ Date: '4/12/99 0:00', Baro: '[illisible]', Position: '14.25N 41.55W' }],
    });
    expect(parseTableReply(reply)[0]?.baro).toBeNull();
  });

  it('reads the engine column as the hours before the slash, not hours-concatenated-with-tenths', () => {
    // The engine column is written "hours/tenths" ("2904.1/112", "3562/897").
    // Stripping the slash and concatenating both sides would fabricate
    // 2904.1112, a reading that was never on the page.
    const reply = JSON.stringify({
      columns: ['Date', 'Moteur', 'Position'],
      rows: [{ Date: '4/12/99 0:00', Moteur: '2904.1/112', Position: '14.25N 41.55W' }],
    });
    expect(parseTableReply(reply)[0]?.engine).toBe(2904.1);
  });

  it('reads a whole-number engine reading before the slash', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Moteur', 'Position'],
      rows: [{ Date: '4/12/99 0:00', Moteur: '3562/897', Position: '14.25N 41.55W' }],
    });
    expect(parseTableReply(reply)[0]?.engine).toBe(3562);
  });

  it('still parses a clean number with no slash', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Baro', 'Position'],
      rows: [{ Date: '4/12/99 0:00', Baro: '1016.1', Position: '14.25N 41.55W' }],
    });
    expect(parseTableReply(reply)[0]?.baro).toBe(1016.1);
  });

  it('throws on a malformed row entry, naming its index, instead of absorbing it silently or crashing formlessly', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W', Remarques: 'a' },
        'not an object',
        null,
        42,
      ],
    });
    expect(() => parseTableReply(reply)).toThrow(/row 1/u);
  });
});

describe('parseTableReply, on a header it cannot anchor', () => {
  it('refuses a table whose rows carry no date column, rather than returning none', () => {
    // The silent version of this cost a real page: 20 rows read, no header
    // mapped to `date`, every row dropped by toLogEntries, and the pass recorded
    // as attempted so the page would never come back. A page that cannot be
    // anchored in time must fail loudly and stay pending.
    const reply = JSON.stringify({
      columns: ['Jour', 'Position', 'Remarques'],
      rows: [{ Jour: '9/7 13h20', Position: '14.25N 41.55W', Remarques: 'Départ' }],
    });
    expect(() => parseTableReply(reply)).toThrow(/no date column/u);
  });

  it('still accepts a page whose table is genuinely empty', () => {
    const reply = JSON.stringify({ columns: ['Jour', 'Position'], rows: [] });
    expect(parseTableReply(reply)).toEqual([]);
  });
});

describe('parseTableYear', () => {
  it('reads the year the page shows outside its table', () => {
    // Page 3 writes "9/7" and "10/7" in the ruled column and nowhere writes the
    // year in the table at all — it is on the Expo'98 sticker pasted above the
    // binding. Without it every row on the page is undatable.
    expect(parseTableYear(JSON.stringify({ year: 1998, columns: [], rows: [] }))).toBe(1998);
  });

  it('is null when the page shows no year, rather than guessing one', () => {
    expect(parseTableYear(JSON.stringify({ columns: [], rows: [] }))).toBeNull();
    expect(parseTableYear(JSON.stringify({ year: null, columns: [], rows: [] }))).toBeNull();
  });

  it('refuses a year outside the voyage, which is a misread and not a date', () => {
    expect(parseTableYear(JSON.stringify({ year: 1898, columns: [], rows: [] }))).toBeNull();
  });
});

describe('parseTableReply, on a page whose day is written outside the Date column', () => {
  it('keeps the day the model read off the page for a row that shows only a time', () => {
    // Page 47 heads its column `Date heure` and fills it with 11h45, 15.10,
    // 17:00 — times, no days. The day is in the remark: "Départ Grande Anse
    // d'Arlet (3/01/02)". The model can see that; the parser cannot reconstruct
    // it from the cell it was given.
    const reply = JSON.stringify({
      year: 2002,
      columns: ['Date heure', 'Position', 'Remarques'],
      rows: [{
        'Date heure': '15.10', Position: "Anse d'Arlet",
        Remarques: "Départ Grande Anse d'Arlet (3/01/02)", dateISO: '2002-01-03',
      }],
    });
    expect(parseTableReply(reply)[0]?.dateISO).toBe('2002-01-03');
  });

  it('drops a dateISO outside the voyage rather than trusting it', () => {
    const reply = JSON.stringify({
      columns: ['Date'], rows: [{ Date: '3/01', dateISO: '2019-01-03' }],
    });
    expect(parseTableReply(reply)[0]?.dateISO).toBeNull();
  });

  it('leaves dateISO null when the model did not offer one', () => {
    const reply = JSON.stringify({ columns: ['Date'], rows: [{ Date: '3/01/02' }] });
    expect(parseTableReply(reply)[0]?.dateISO).toBeNull();
  });
});
