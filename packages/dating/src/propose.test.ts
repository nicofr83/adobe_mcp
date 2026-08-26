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

// Deliberately not in ordinal order: a fixture that already happens to be
// scan-ordered can't tell a real sort from a missing one (item 6).
const photos: AlbumPhoto[] = [
  { id: 'a3', ordinal: 3 }, { id: 'a1', ordinal: 1 }, { id: 'a2', ordinal: 2 },
];

describe('proposeForAlbum', () => {
  it('dates every photo inside the window, in album order', () => {
    const out = proposeForAlbum(photos, window, []);
    const byId = new Map(out.map((p) => [p.photoId, p.date]));
    expect(byId.get('a1')).toBe('1999-08-05');
    expect(byId.get('a2')).toBe('1999-08-06');
    expect(byId.get('a3')).toBe('1999-08-07');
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
      target: { type: 'photo', id: 'a2' },
      value: { date: '1999-08-04' },
    }]);
    const second = out.find((p) => p.photoId === 'a2');
    expect(second?.date).toBe('1999-08-04');
    expect(second?.confidence).toBe('manual');
    expect(second?.dateSource).toBe('manual');
  });

  it('proposes nothing when the album maps to no window', () => {
    expect(proposeForAlbum(photos, null, [])).toEqual([]);
  });

  it('cites no evidence and no span for a hand date outside every fix', () => {
    // A hand dating can place a photo anywhere, including six years outside
    // the album's window. The two boundary fixes did not date it — citing
    // them as evidence would be a claim the data does not support.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_1', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 'a2' },
      value: { date: '2005-01-01' },
    }]);
    const second = out.find((p) => p.photoId === 'a2');
    expect(second?.date).toBe('2005-01-01');
    expect(second?.evidence).toEqual([]);
    expect(second?.spanHours).toBeNull();
    expect(second?.latitude).toBeNull();
    expect(second?.positionSource).toBeNull();
  });

  it('throws on an empty annotation target id, naming the annotation', () => {
    // Since a photo is keyed by its cloudAssetId, any non-empty string is a
    // well-formed id that simply may match nothing (tested below). An id that is
    // blank is the one that cannot be told apart from an annotation nobody read.
    const bad = [{
      id: 'ann_bad', at: '2026-08-25T00:00:00Z', kind: 'dating' as const,
      target: { type: 'photo' as const, id: '  ' },
      value: { date: '1999-08-04' },
    }];
    expect(() => proposeForAlbum(photos, window, bad)).toThrowError(/ann_bad/);
  });

  it('accepts a target id given as a plain string', () => {
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_num', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 'a2' },
      value: { date: '1999-08-04' },
    }]);
    expect(out.find((p) => p.photoId === 'a2')?.dateSource).toBe('manual');
  });

  it('stays silent on a well-formed id that matches no photo in this album', () => {
    // The normal case, thousands of times over: an annotation for a photo
    // that simply isn't in this album. Not an error.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_elsewhere', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 'a9999' },
      value: { date: '1999-08-04' },
    }]);
    expect(out).toHaveLength(3);
    expect(out.every((p) => p.dateSource === 'logbook-bracket')).toBe(true);
  });

  it('uses the exact timestamp that placed a photo to find its bracket, not a noon re-parse', () => {
    // Window wider than the fixes it contains: three photos spread evenly
    // across day1..day21 land on day6, day11 and day16 — day16 exactly on
    // the second fix. Re-parsing the date at noon UTC would push that photo
    // a few hours past its own fix and lose the bracket entirely.
    const wideWindow: Window = {
      from: Date.parse('1999-01-01T00:00:00Z'),
      to: Date.parse('1999-01-21T00:00:00Z'),
      fixes: [
        { at: Date.parse('1999-01-06T00:00:00Z'), lat: 10, lon: 0, id: 'l1' },
        { at: Date.parse('1999-01-16T00:00:00Z'), lat: 20, lon: 0, id: 'l2' },
      ],
    };
    const threePhotos: AlbumPhoto[] = [
      { id: 'a1', ordinal: 1 }, { id: 'a2', ordinal: 2 }, { id: 'a3', ordinal: 3 },
    ];
    const out = proposeForAlbum(threePhotos, wideWindow, []);
    const byId = new Map(out.map((p) => [p.photoId, p]));
    expect(byId.get('a1')?.date).toBe('1999-01-06');
    expect(byId.get('a2')?.date).toBe('1999-01-11');
    expect(byId.get('a3')?.date).toBe('1999-01-16');
    for (const id of ['a1', 'a2', 'a3']) {
      expect(byId.get(id)?.spanHours).toBeCloseTo(240, 0);
      expect(byId.get(id)?.positionSource).toBe('logbook-interpolated');
    }
  });
});
