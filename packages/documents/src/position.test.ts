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
