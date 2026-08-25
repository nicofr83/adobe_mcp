import { describe, expect, it } from 'vitest';
import { groupFromAlbumPath, parseAlbumName, resolveMonth } from './folderName.ts';

describe('parseAlbumName', () => {
  it('reads a full date and the outing after it', () => {
    expect(parseAlbumName('2015-12-30 zoo')).toEqual({
      year: 2015, month: 12, day: 30, sequence: null, group: 'zoo', dateSource: 'folder-exact',
    });
  });

  it('keeps a multi-word outing intact', () => {
    expect(parseAlbumName('2014-10-03 EricBabette Casela').group).toBe('EricBabette Casela');
    expect(parseAlbumName('2016-06-27 Kite posteLafayette').group).toBe('Kite posteLafayette');
  });

  it('handles a bare full date', () => {
    const parsed = parseAlbumName('2019-09-26');
    expect(parsed.dateSource).toBe('folder-exact');
    expect(parsed.group).toBeNull();
  });

  it('reports YYYY-NN as a sequence until the photos say otherwise', () => {
    // 1999-07 is very likely July, but the name alone cannot prove it.
    expect(parseAlbumName('1999-07 Nans les Pins')).toEqual({
      year: 1999, month: null, day: null, sequence: 7,
      group: 'Nans les Pins', dateSource: 'folder-sequence',
    });
  });

  it('reports a number that cannot be a month as a sequence', () => {
    expect(parseAlbumName('2002-24 TCI')).toMatchObject({
      year: 2002, month: null, sequence: 24, group: 'TCI', dateSource: 'folder-sequence',
    });
  });

  it('reads a year with an outing', () => {
    expect(parseAlbumName('2015 champs de courses')).toEqual({
      year: 2015, month: null, day: null, sequence: null,
      group: 'champs de courses', dateSource: 'folder-year',
    });
  });

  it('reads a bare year', () => {
    expect(parseAlbumName('1969')).toMatchObject({
      year: 1969, group: null, dateSource: 'folder-year',
    });
  });

  it('reads a two-digit year as last century, not this one', () => {
    expect(parseAlbumName('87-12 Bois Colombes')).toMatchObject({
      year: 1987, month: 12, group: 'Bois Colombes', dateSource: 'folder-month',
    });
  });

  it('treats a name with no date as an outing only', () => {
    expect(parseAlbumName('Nico Iphone')).toEqual({
      year: null, month: null, day: null, sequence: null,
      group: 'Nico Iphone', dateSource: 'none',
    });
    expect(parseAlbumName('aTrier').group).toBe('aTrier');
  });

  it('does not mistake a year range for a date', () => {
    const parsed = parseAlbumName('1970-1979');
    expect(parsed.month).toBeNull();
    expect(parsed.sequence).toBeNull();
  });

  it('rejects an impossible month in a full date', () => {
    expect(parseAlbumName('2002-24-01 odd').dateSource).not.toBe('folder-exact');
  });

  it('strips separators between the date and the outing', () => {
    expect(parseAlbumName('2004-73 - maroc 2004').group).toBe('maroc 2004');
    expect(parseAlbumName('2008_01_29 - Ravallement').group).toBeTruthy();
  });

  it('keeps accents and case', () => {
    expect(parseAlbumName('1993-12 Noël à Crespières').group).toBe('Noël à Crespières');
  });
});

describe('resolveMonth', () => {
  const july = parseAlbumName('1999-07 Nans les Pins');
  const cap = (year: number, ...months: number[]) => months.map((month) => ({ year, month }));

  it('confirms the month when same-year photos agree', () => {
    const resolved = resolveMonth(july, cap(1999, 7, 7, 7, 7, 8));
    expect(resolved.month).toBe(7);
    expect(resolved.sequence).toBeNull();
    expect(resolved.dateSource).toBe('folder-month');
  });

  it('keeps it a sequence when same-year photos spread across the year', () => {
    const resolved = resolveMonth(july, cap(1999, 1, 4, 7, 9, 11));
    expect(resolved.month).toBeNull();
    expect(resolved.sequence).toBe(7);
  });

  it('ignores scan dates and trusts the folder', () => {
    // "1992-08 Empuria Brava" holds photos stamped 2013-12-29: the scan date.
    const august = parseAlbumName('1992-08 Empuria Brava');
    const scanned = resolveMonth(august, cap(2013, 12, 12, 12, 12));
    expect(scanned.month).toBe(8);
    expect(scanned.dateSource).toBe('folder-month-assumed');
  });

  it('assumes a month when nothing can confirm it', () => {
    expect(resolveMonth(july, []).month).toBe(7);
    expect(resolveMonth(july, []).dateSource).toBe('folder-month-assumed');
  });

  it('never promotes a number that cannot be a month', () => {
    const trip = parseAlbumName('2002-24 TCI');
    expect(resolveMonth(trip, cap(2002, 6, 6, 6)).month).toBeNull();
    expect(resolveMonth(trip, []).month).toBeNull();
  });

  it('does not touch a name that already carried a real date', () => {
    const exact = parseAlbumName('2015-12-30 zoo');
    expect(resolveMonth(exact, cap(2015, 1, 1, 1))).toEqual(exact);
  });
});

describe('groupFromAlbumPath', () => {
  it('takes the outing from the deepest folder', () => {
    expect(groupFromAlbumPath('2015/2015-12-30 zoo')).toBe('zoo');
  });

  it('returns nothing for the export buckets', () => {
    expect(groupFromAlbumPath('_root/Nico Iphone')).toBeNull();
    expect(groupFromAlbumPath('a_deplacer/2018')).toBeNull();
  });

  it('returns nothing when the folder is only a date', () => {
    expect(groupFromAlbumPath('2019/2019-09-26')).toBeNull();
  });

  it('handles a single-segment path', () => {
    expect(groupFromAlbumPath('Perso')).toBe('Perso');
  });
});
