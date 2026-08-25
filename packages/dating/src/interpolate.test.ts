import { describe, expect, it } from 'vitest';
import { distributeAcross, interpolatePosition, type TimedFix } from './interpolate.ts';

const at = (iso: string, lat: number, lon: number): TimedFix => ({
  at: Date.parse(iso), lat, lon,
});

describe('interpolatePosition', () => {
  it('returns the midpoint at the midpoint in time', () => {
    const p = interpolatePosition(
      at('1999-12-04T00:00:00Z', 14, -42),
      at('1999-12-04T10:00:00Z', 15, -43),
      Date.parse('1999-12-04T05:00:00Z'),
    );
    expect(p?.lat).toBeCloseTo(14.5, 6);
    expect(p?.lon).toBeCloseTo(-42.5, 6);
  });

  it('returns the endpoints exactly', () => {
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    const b = at('1999-12-04T10:00:00Z', 15, -43);
    expect(interpolatePosition(a, b, a.at)).toMatchObject({ lat: 14, lon: -42 });
    expect(interpolatePosition(a, b, b.at)).toMatchObject({ lat: 15, lon: -43 });
  });

  it('reports how far apart the two fixes were, which bounds the error', () => {
    const p = interpolatePosition(
      at('1999-12-04T00:00:00Z', 14, -42),
      at('1999-12-04T10:00:00Z', 15, -43),
      Date.parse('1999-12-04T05:00:00Z'),
    );
    expect(p?.spanHours).toBeCloseTo(10, 6);
  });

  it('refuses a time outside the pair rather than extrapolating', () => {
    // Beyond the last fix the boat could be anywhere. Saying nothing is the
    // honest answer; a linear guess would look like data.
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    const b = at('1999-12-04T10:00:00Z', 15, -43);
    expect(interpolatePosition(a, b, Date.parse('1999-12-05T00:00:00Z'))).toBeNull();
  });

  it('returns null when the two fixes share a timestamp', () => {
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    expect(interpolatePosition(a, { ...a, lat: 15 }, a.at)).toBeNull();
  });
});

describe('distributeAcross', () => {
  it('spreads photos evenly inside the window', () => {
    const out = distributeAcross(3, Date.parse('1999-08-04T00:00:00Z'), Date.parse('1999-08-08T00:00:00Z'));
    expect(out).toEqual(['1999-08-05', '1999-08-06', '1999-08-07']);
  });

  it('puts a single photo in the middle of the window', () => {
    const out = distributeAcross(1, Date.parse('1999-08-04T00:00:00Z'), Date.parse('1999-08-06T00:00:00Z'));
    expect(out).toEqual(['1999-08-05']);
  });

  it('returns nothing for an empty album', () => {
    expect(distributeAcross(0, 0, 1)).toEqual([]);
  });
});
