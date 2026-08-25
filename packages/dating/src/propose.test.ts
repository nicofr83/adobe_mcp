import { describe, expect, it } from 'vitest';
import { proposeForAlbum, type AlbumPhoto, type Window } from './propose.ts';

const window: Window = {
  from: Date.parse('1999-08-04T00:00:00Z'),
  to: Date.parse('1999-08-08T00:00:00Z'),
  fixes: [
    { at: Date.parse('1999-08-04T00:00:00Z'), lat: 38.7, lon: -9.1, id: 'l1' },
    { at: Date.parse('1999-08-08T00:00:00Z'), lat: 39.6, lon: -8.9, id: 'l2' },
  ],
};

const photos: AlbumPhoto[] = [
  { id: 1, ordinal: 1 }, { id: 2, ordinal: 2 }, { id: 3, ordinal: 3 },
];

describe('proposeForAlbum', () => {
  it('dates every photo inside the window, in album order', () => {
    const out = proposeForAlbum(photos, window, []);
    expect(out.map((p) => p.date)).toEqual(['1999-08-05', '1999-08-06', '1999-08-07']);
  });

  it('carries the evidence and the span that bounds the error', () => {
    const out = proposeForAlbum(photos, window, []);
    expect(out[0]?.evidence).toEqual(['l1', 'l2']);
    expect(out[0]?.spanHours).toBeCloseTo(96, 0);
    expect(out[0]?.confidence).toBe('proposed');
  });

  it('interpolates a position between the surrounding fixes', () => {
    const out = proposeForAlbum(photos, window, []);
    expect(out[1]?.latitude).toBeGreaterThan(38.7);
    expect(out[1]?.latitude).toBeLessThan(39.6);
  });

  it('a hand dating wins, and the computed value is not even offered', () => {
    // All four annotation kinds outrank machine output. A dating is the
    // strongest: a person recognised the place.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_1', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 2 },
      value: { date: '1999-08-04' },
    }]);
    const second = out.find((p) => p.photoId === 2);
    expect(second?.date).toBe('1999-08-04');
    expect(second?.confidence).toBe('manual');
    expect(second?.dateSource).toBe('manual');
  });

  it('proposes nothing when the album maps to no window', () => {
    expect(proposeForAlbum(photos, null, [])).toEqual([]);
  });
});
