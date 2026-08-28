import { describe, expect, it } from 'vitest';
import { PLACES, placesForAlbum } from './places.ts';

const named = (albumPath: string): string[] => placesForAlbum(albumPath).map((p) => p.name);

describe('placesForAlbum', () => {
  it('reads an abbreviation the logbook never writes', () => {
    // The whole reason for this module. The logbook writes Turks, Caicos, Provo,
    // Grand Turk — never "TCI" — so matching the album name against its text
    // found nothing and left 51 photographs undated. The position does not care
    // what either of them calls the place.
    expect(named('2002/2002-24 TCI')).toEqual(['Turks & Caicos']);
    expect(named('2002/2002-29 4Laud2')).toEqual(['Fort Lauderdale']);
  });

  it('reads both ends of a passage, in the order the name writes them', () => {
    expect(named('2002/2002-05-BVI - Turk and Caicos'))
      .toEqual(['British Virgin Islands', 'Turks & Caicos']);
    expect(named('1998-1999/1999-12 Capvert Guadeloupe'))
      .toEqual(['Cap Vert', 'Guadeloupe']);
  });

  it('tells the saints apart', () => {
    // `Ste` is Sainte and `St` is Saint. A place term of "saint" alone would
    // make Sainte-Lucie, Saint-Martin and Saint-Vincent the same island.
    expect(named('2000-2001/2000-07 Ste Lucie')).toEqual(['Sainte-Lucie']);
    expect(named('2000-2001/2000-08-Saint Vincent')).toEqual(['Saint-Vincent']);
    expect(named('2002/2002-04-Ghislaine est a Saint Martin')).toEqual(['Saint-Martin']);
  });

  it('names nothing for a bare year', () => {
    // A year-level album is the pile of photographs that were never filed. It
    // is not a place and must not be made to look like one.
    expect(named('2000-2001/2000')).toEqual([]);
    expect(named('2002/2002')).toEqual([]);
  });

  it('does not read the numeric prefix as a place', () => {
    // `2002-38Dec02` — the digits are a sequence and a month, and neither is
    // evidence. Nothing in it names anywhere.
    expect(named('2002/2002-38Dec02')).toEqual([]);
  });

  it('names a place the boat never sailed to', () => {
    // Reachable by aeroplane, not by Funiculi Funicula. Naming it is right;
    // the logbook having no fix inside its box is the answer, and that is a
    // different verdict from "the album names nowhere".
    expect(named('1998-1999/1999-03 Maldives')).toEqual(['Maldives']);
  });

  it('does not name the same place twice', () => {
    expect(named('2002/2002-07-For Lauderdale 2')).toEqual(['Fort Lauderdale']);
  });
});

describe('PLACES', () => {
  it('gives every place a box with south below north and west below east', () => {
    for (const place of PLACES) {
      const [south, north, west, east] = place.box;
      expect(south, place.name).toBeLessThan(north);
      expect(west, place.name).toBeLessThan(east);
    }
  });

  it('writes every term in the normalised form the matcher compares against', () => {
    // A term carrying an accent or a capital can never match, and would fail
    // silently — the album would simply come out as naming nowhere.
    for (const place of PLACES) {
      for (const term of place.terms) {
        expect(term, `${place.name}: ${term}`).toBe(term.normalize('NFD')
          .replace(/[̀-ͯ]/gu, '').toLowerCase());
      }
    }
  });
});
