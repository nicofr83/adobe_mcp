import { describe, expect, it } from 'vitest';
import { checkRun, findOutliers, haversineKm, type Fix } from './plausibility.ts';

const fix = (id: string, at: string, lat: number, lon: number): Fix => ({ id, at, lat, lon });

describe('haversineKm', () => {
  it('measures a degree of latitude as about 111 km', () => {
    expect(haversineKm(fix('a', '', 0, 0), fix('b', '', 1, 0))).toBeCloseTo(111.2, 0);
  });

  it('shrinks a degree of longitude with the cosine of the latitude', () => {
    const atEquator = haversineKm(fix('a', '', 0, 0), fix('b', '', 0, 1));
    const at60 = haversineKm(fix('a', '', 60, 0), fix('b', '', 60, 1));
    expect(at60 / atEquator).toBeCloseTo(0.5, 2);
  });
});

describe('checkRun', () => {
  // Two real consecutive fixes from page 24 of the logbook: 3 hours apart,
  // 29 km, 5.3 knots — comfortably inside what the boat can do.
  const real: Fix[] = [
    fix('l1', '1999-12-04T00:00:00Z', 14 + 25 / 60, -(41 + 55 / 60)),
    fix('l2', '1999-12-04T03:00:00Z', 14 + 28 / 60, -(42 + 11 / 60)),
  ];

  it('passes a run the boat could actually sail', () => {
    expect(checkRun(real)).toEqual([]);
  });

  it('flags a jump that needs more than 15 knots', () => {
    const jumped = [real[0] as Fix, fix('l2', '1999-12-04T01:00:00Z', 14.5, -44)];
    const flags = checkRun(jumped);
    expect(flags).toHaveLength(1);
    expect(flags[0]?.fromId).toBe('l1');
    expect(flags[0]?.toId).toBe('l2');
    expect(flags[0]?.knots).toBeGreaterThan(15);
  });

  it('reports the numbers a person needs to judge, not a verdict', () => {
    // A flag cannot say WHICH value is wrong. In testing this check caught a
    // misread digit, a skipped row and a misread time; only a person can tell
    // those apart, so it hands over the evidence and stops.
    const flags = checkRun([real[0] as Fix, fix('l2', '1999-12-04T01:00:00Z', 14.5, -44)]);
    expect(flags[0]).toMatchObject({ fromId: 'l1', toId: 'l2' });
    expect(flags[0]?.km).toBeGreaterThan(0);
    expect(flags[0]?.hours).toBeCloseTo(1, 3);
  });

  it('ignores a pair with no elapsed time rather than dividing by zero', () => {
    const same = [
      fix('a', '1999-12-04T00:00:00Z', 14, -41),
      fix('b', '1999-12-04T00:00:00Z', 14.1, -41),
    ];
    expect(() => checkRun(same)).not.toThrow();
    expect(checkRun(same)).toHaveLength(1);
  });

  it('accepts a different ceiling', () => {
    expect(checkRun(real, 4)).toHaveLength(1);
    expect(checkRun(real, 15)).toHaveLength(0);
  });

  it('skips fixes with no position instead of treating them as the equator', () => {
    // Many rows record a time and a remark with no coordinate. Reading a missing
    // position as 0,0 would put the boat in the Gulf of Guinea and flag every
    // neighbour.
    const withGap: Fix[] = [
      real[0] as Fix,
      { id: 'l1b', at: '1999-12-04T01:00:00Z', lat: null, lon: null },
      real[1] as Fix,
    ];
    expect(checkRun(withGap)).toEqual([]);
  });
});

describe('findOutliers', () => {
  const fix = (id: string, at: string, lat: number, lon: number): Fix => ({ id, at, lat, lon });

  it('names the fix that cannot be reached from before and cannot reach after', () => {
    // `18.25 164.36` was read as 18°25'N 164°36'W, in the Pacific, between two
    // Caribbean fixes an hour apart. checkRun flags both legs and refuses to
    // say which end is wrong, which is right when only one leg is bad. With
    // both legs impossible the middle fix is the only common term.
    expect(findOutliers([
      fix('a', '2002-03-12T17:00:00Z', 18.40, -64.55),
      fix('bad', '2002-03-12T18:00:00Z', 18.42, -164.60),
      fix('c', '2002-03-12T19:00:00Z', 18.45, -64.50),
    ])).toEqual(['bad']);
  });

  it('names nobody when every leg is sailable', () => {
    expect(findOutliers([
      fix('a', '2002-03-12T00:00:00Z', 18.40, -64.55),
      fix('b', '2002-03-12T06:00:00Z', 18.60, -64.80),
      fix('c', '2002-03-12T12:00:00Z', 18.80, -65.00),
    ])).toEqual([]);
  });

  it('leaves a pair alone when only one of the two legs is impossible', () => {
    // One bad leg has two possible authors and the arithmetic cannot choose.
    // Dropping a position that may be the right one loses a fix the dating
    // depends on; leaving both is recoverable, and checkRun already reports it.
    expect(findOutliers([
      fix('a', '2002-03-12T00:00:00Z', 18.40, -64.55),
      fix('b', '2002-03-12T01:00:00Z', 28.40, -64.55),
      fix('c', '2002-03-12T20:00:00Z', 28.45, -64.50),
    ])).toEqual([]);
  });

  it('never blames an endpoint, which has only one leg to judge it by', () => {
    expect(findOutliers([
      fix('first', '2002-03-12T00:00:00Z', 48.40, -4.55),
      fix('b', '2002-03-12T01:00:00Z', 18.40, -64.55),
      fix('c', '2002-03-12T07:00:00Z', 18.60, -64.80),
    ])).toEqual([]);
  });

  it('judges across a fix that carries no usable time', () => {
    expect(findOutliers([
      fix('a', '2002-03-12T17:00:00Z', 18.40, -64.55),
      fix('bad', '2002-03-12T18:00:00Z', 18.42, -164.60),
      fix('c', '2002-03-12T19:00:00Z', 18.45, -64.50),
    ], 15)).toEqual(['bad']);
  });
});
