import { describe, expect, it } from 'vitest';
import { formatDegreesMinutes, parseDegreesMinutes, parsePositionPair } from './position.ts';

describe('parseDegreesMinutes', () => {
  it('reads degrees and minutes, not decimal degrees', () => {
    // 14.25N is 14 degrees 25 minutes = 14.4167, NOT 14.25.
    expect(parseDegreesMinutes('14.25N')).toBeCloseTo(14 + 25 / 60, 6);
  });

  it('reads tenths of a minute', () => {
    expect(parseDegreesMinutes('14.43.9N')).toBeCloseTo(14 + 43.9 / 60, 6);
  });

  it('makes south and west negative', () => {
    expect(parseDegreesMinutes('41.55W')).toBeCloseTo(-(41 + 55 / 60), 6);
    expect(parseDegreesMinutes('10.30S')).toBeCloseTo(-(10 + 30 / 60), 6);
  });

  it('tolerates the spacing the logbook actually uses', () => {
    expect(parseDegreesMinutes('38.40.9 N')).toBeCloseTo(38 + 40.9 / 60, 6);
    expect(parseDegreesMinutes(' 15 02 N ')).toBeCloseTo(15 + 2 / 60, 6);
  });

  it('rejects minutes of 60 or more, which prove it is not this format', () => {
    // The sequence 14.54N -> 15.02N on page 24 is the evidence for the format:
    // minutes roll over at 60. A value of 14.75N would mean the page was read
    // as decimal, and silently accepting it puts the boat 48 km away.
    expect(() => parseDegreesMinutes('14.75N')).toThrow(/minutes/u);
    expect(() => parseDegreesMinutes('14.60N')).toThrow(/minutes/u);
  });

  it('rejects a string it cannot understand rather than guessing', () => {
    expect(() => parseDegreesMinutes('N Alcantara')).toThrow(/unparseable/u);
    expect(() => parseDegreesMinutes('')).toThrow(/unparseable/u);
  });
});

describe('parsePositionPair', () => {
  it('reads the two halves of a Position cell', () => {
    expect(parsePositionPair('14.25N 41.55W')).toEqual({
      lat: 14 + 25 / 60, lon: -(41 + 55 / 60),
    });
  });

  it('returns null for a place name, which the column holds before Aug 1999', () => {
    // Early pages put "N Alcantara" or "Arrivée Cascais" in the Position column.
    // That is not a failure to parse, it is a different kind of entry.
    expect(parsePositionPair('N Alcantara')).toBeNull();
    expect(parsePositionPair('Sortie Alcantara / Arrivée Cascais')).toBeNull();
  });

  it('returns null rather than half a position', () => {
    expect(parsePositionPair('14.25N')).toBeNull();
  });
});

describe('formatDegreesMinutes', () => {
  it('round-trips a parsed value', () => {
    expect(formatDegreesMinutes(parseDegreesMinutes('14.43.9N'), 'lat')).toBe('14.43.9N');
    expect(formatDegreesMinutes(parseDegreesMinutes('41.55W'), 'lon')).toBe('41.55.0W');
  });
});

describe('parseDegreesMinutes, on the shapes that were read wrong', () => {
  it('reads minutes written with two decimals', () => {
    // `38.50.46N` is 38 degrees 50.46 minutes. Allowing only one decimal made
    // the pattern slide right and match `50.46N` instead — 50 degrees 46
    // minutes, 1 300 km north, and inside no range check that would catch it.
    expect(parseDegreesMinutes('38.50.46N')).toBeCloseTo(38 + 50.46 / 60, 6);
    expect(parseDegreesMinutes('39.13.58N')).toBeCloseTo(39 + 13.58 / 60, 6);
  });

  it('rejects a latitude past the pole', () => {
    // `1556.5N` is 15 degrees 56.5 minutes with the space lost. Read as 556
    // degrees it passed every check there was, because there was no check on
    // degrees at all.
    expect(() => parseDegreesMinutes('556.5N')).toThrow(/degrees/u);
    expect(() => parseDegreesMinutes('91.00N')).toThrow(/degrees/u);
  });

  it('rejects a longitude past the antimeridian', () => {
    // `6451.5 W` is 64 degrees 51.5 minutes; read as 451 degrees it put the
    // boat a full turn and a half around the world.
    expect(() => parseDegreesMinutes('451.5W')).toThrow(/degrees/u);
  });

  it('still accepts a longitude between 90 and 180, which a latitude may not be', () => {
    expect(parseDegreesMinutes('120.30W')).toBeCloseTo(-(120 + 0.5), 6);
  });
});

describe('parsePositionPair, on the shapes that were read wrong', () => {
  it('reads a whole cell whose minutes carry two decimals', () => {
    // The pair scanner has its own pattern, and fixing only parseDegreesMinutes
    // left this cell reading 50.77N — the scanner still cut `50.46N` out of
    // `38.50.46N` and handed a well-formed, wrong candidate to a parser that
    // had no way to know.
    expect(parsePositionPair('38.50.46N 9.14.56W')).toEqual({
      lat: 38 + 50.46 / 60, lon: -(9 + 14.56 / 60),
    });
  });

  it('reads degrees and minutes separated by a space', () => {
    expect(parsePositionPair('38 39.5N, 9 18.94W')).toEqual({
      lat: 38 + 39.5 / 60, lon: -(9 + 18.94 / 60),
    });
  });
});

describe('parsePositionPair, when the hemisphere letter is misread', () => {
  it('reads the second half as a longitude when both letters say north', () => {
    // Four cells read `17.32N 62.23.9N`, `18.16 N 63.39 N` and the like. Taking
    // the letter at its word put the boat in the Indian Ocean. A pair is one
    // latitude and one longitude, and this logbook never leaves the western
    // Atlantic: 543 positions, none south, none east.
    expect(parsePositionPair('17.32N 62.23.9N')).toEqual({
      lat: 17 + 32 / 60, lon: -(62 + 23.9 / 60),
    });
  });
});
