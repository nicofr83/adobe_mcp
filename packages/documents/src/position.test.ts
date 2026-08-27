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

describe('parsePositionPair, when the page omits the hemisphere', () => {
  // 201 cells came out of the transcription as place names because no letter
  // was written beside the figures. Read as north and west they all fall inside
  // the voyage: 5-50 N, 85-0 W, not one outside. The book never leaves the
  // western Atlantic — of the positions that do carry letters, none is south
  // and none is east — so the letter is the only thing missing, not the fact.
  it('reads a bare pair as north and west', () => {
    expect(parsePositionPair('38.41 / 9.16')).toEqual({
      lat: 38 + 41 / 60, lon: -(9 + 16 / 60),
    });
  });

  it('reads a pair where only the latitude is lettered', () => {
    expect(parsePositionPair('38.25.6N 9.02.0')).toEqual({
      lat: 38 + 25.6 / 60, lon: -(9 + 2 / 60),
    });
  });

  it('reads degrees and minutes joined by a dash', () => {
    expect(parsePositionPair('Départ Alcantara / 38-41, 9-15W / Arrivée à Cascais')).toEqual({
      lat: 38 + 41 / 60, lon: -(9 + 15 / 60),
    });
  });

  it('reads a pair written inside a sentence', () => {
    expect(parsePositionPair('Sud du Tage 38.41/9.05W')).toEqual({
      lat: 38 + 41 / 60, lon: -(9 + 5 / 60),
    });
  });

  it('reads a colon between degrees and minutes', () => {
    expect(parsePositionPair('33:03 N 16.15.5W')).toEqual({
      lat: 33 + 3 / 60, lon: -(16 + 15.5 / 60),
    });
  });

  it('still refuses a place name that happens to carry a figure', () => {
    // `Sud 1.5m Sesimbra` is a depth and a village. One figure pair is not a
    // position, and inventing a longitude for it would be worse than leaving
    // the cell as the place name it is.
    expect(parsePositionPair('Sud 1.5m Sesimbra')).toBeNull();
    expect(parsePositionPair('Arrivée Cascais')).toBeNull();
  });
});

describe('parsePositionPair, on a token that would swallow the next number', () => {
  it('does not let the fraction of a minute cross a space', () => {
    // `18.25 164.36` was read as 18 degrees 25.16 minutes and 4 degrees 36
    // minutes: the optional fraction group jumped the space and took the `16`
    // off the longitude, leaving `4.36` behind. Degrees and minutes may be
    // parted by a space, a dash or a colon; the fraction of a minute is only
    // ever written after a point.
    expect(parsePositionPair('18.25 164.36')).toEqual({
      lat: 18 + 25 / 60, lon: -(164 + 36 / 60),
    });
  });

  it('still reads a fraction written after a point', () => {
    expect(parsePositionPair('38 39.5N, 9 18.94W')).toEqual({
      lat: 38 + 39.5 / 60, lon: -(9 + 18.94 / 60),
    });
  });
});

describe('parsePositionPair, when the pen left a space after the point', () => {
  it('reads degrees and minutes parted by a point and a space', () => {
    // `18. 20.0 N 64.47.8` lost its degrees entirely and came out 20°00'N,
    // 185 km from the anchorage either side of it. The coherence pass caught
    // that, but a fix withdrawn is a fix lost: the cell was legible all along.
    expect(parsePositionPair('18. 20.0 N 64.47.8')).toEqual({
      lat: 18 + 20 / 60, lon: -(64 + 47.8 / 60),
    });
  });
});

describe('positions the book wrote in another hand', () => {
  it('reads degrees and minutes with the separator lost', () => {
    // Page 24 runs six of these in a row across the Atlantic. `1505N` is
    // 15 degrees 05 minutes; there is simply no point between them.
    const p = parsePositionPair('1505N 45.51W');
    expect(p?.lat).toBeCloseTo(15 + 5 / 60, 6);
    expect(p?.lon).toBeCloseTo(-(45 + 51 / 60), 6);
  });

  it('reads a lost separator that carries a fraction of a minute', () => {
    // `1556.5N` is 15 degrees 56.5 minutes. Read as 556 degrees it passed every
    // test there was until degrees were bounded — and bounding only rejected the
    // wrong reading, it never produced the right one.
    const p = parsePositionPair('1556.5N  61.26W');
    expect(p?.lat).toBeCloseTo(15 + 56.5 / 60, 6);
    expect(p?.lon).toBeCloseTo(-(61 + 26 / 60), 6);
  });

  it('reads a group whose minutes cannot be minutes as decimal degrees', () => {
    // 91 is not a number of minutes, so the longitude is decimal. The latitude
    // beside it proves nothing and therefore stays degrees and minutes: the row
    // is `Départ Provo`, and Providenciales is 21.78 N — which 21 degrees 50
    // minutes is, and 21.50 decimal is not.
    const p = parsePositionPair('21.50N 72.91W');
    expect(p?.lat).toBeCloseTo(21 + 50 / 60, 6);
    expect(p?.lon).toBeCloseTo(-72.91, 6);
  });

  it('takes each group on its own terms, because one cell mixes both', () => {
    // Page 16 writes `27.46.9N 15.86`. The latitude carries a fraction of a
    // minute, so it is degrees and minutes; the longitude cannot be. Both
    // readings land on Gran Canaria, which is where the boat was.
    const p = parsePositionPair('27.46.9N 15.86');
    expect(p?.lat).toBeCloseTo(27 + 46.9 / 60, 6);
    expect(p?.lon).toBeCloseTo(-15.86, 6);
  });

  it('still refuses half a fix', () => {
    expect(parsePositionPair('9.15.8')).toBeNull();
  });

  it('leaves an ordinary pair exactly as it was', () => {
    // The rolling minutes of page 24 are the proof that this book is degrees
    // and minutes by default, and nothing above may touch that.
    const first = parsePositionPair('14.54N 45.35W');
    expect(first?.lat).toBeCloseTo(14 + 54 / 60, 6);
    expect(first?.lon).toBeCloseTo(-(45 + 35 / 60), 6);
    const second = parsePositionPair('15.02N 45.51W');
    expect(second?.lat).toBeCloseTo(15 + 2 / 60, 6);
    expect(second?.lon).toBeCloseTo(-(45 + 51 / 60), 6);
  });
});
