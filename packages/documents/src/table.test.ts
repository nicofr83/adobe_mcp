import { describe, expect, it } from 'vitest';
import { TABLE_PROMPT, normaliseHeader, parseTableReply } from './table.ts';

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
