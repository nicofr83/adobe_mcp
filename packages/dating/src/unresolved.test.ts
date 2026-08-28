import { describe, expect, it } from 'vitest';
import type { AlbumPhoto, Proposal } from './propose.ts';
import { reconcile, unresolvedForAlbum, type Unresolved } from './unresolved.ts';

const photo = (id: string, ordinal: number): AlbumPhoto => ({ id, ordinal });

const proposal = (photoId: string): Proposal => ({
  photoId, date: '1999-08-04', dateSource: 'manual',
  latitude: null, longitude: null, positionSource: null,
  evidence: [], spanHours: null, confidence: 'manual',
});

describe('unresolvedForAlbum', () => {
  it('records every photo of an album the logbook never names, with the reason', () => {
    const rows = unresolvedForAlbum(
      '2002/2002-24 Bahamas', [photo('a', 0), photo('b', 1)], [], 'place-not-on-track',
    );
    expect(rows).toEqual([
      { photoId: 'a', albumPath: '2002/2002-24 Bahamas', reason: 'place-not-on-track', candidates: null },
      { photoId: 'b', albumPath: '2002/2002-24 Bahamas', reason: 'place-not-on-track', candidates: null },
    ]);
  });

  it('leaves out the photos a hand dating already resolved', () => {
    // A null window still yields proposals for hand-dated photos. Those are not
    // in doubt, and listing them would put the same photograph in both stores.
    const rows = unresolvedForAlbum(
      '2002/2002-24 Bahamas', [photo('a', 0), photo('b', 1)], [proposal('a')], 'not-a-stay',
    );
    expect(rows.map((r) => r.photoId)).toEqual(['b']);
  });

  it('is empty when the album bracketed, since every photo got a proposal', () => {
    const photos = [photo('a', 0), photo('b', 1)];
    expect(unresolvedForAlbum('2000-2001/2000-09 Ste Lucie', photos,
      [proposal('a'), proposal('b')], null)).toEqual([]);
  });

  it('throws rather than record a doubt it cannot name', () => {
    // reason === null means the album bracketed, and proposeForAlbum emits one
    // proposal per photo. A gap here is a bug upstream; writing a row with no
    // reason would hide it behind a doubt no reader could act on.
    expect(() => unresolvedForAlbum('2000-2001/2000-09 Ste Lucie',
      [photo('a', 0), photo('b', 1)], [proposal('a')], null))
      .toThrow(/2000-09 Ste Lucie/u);
  });
});

const doubt = (photoId: string, albumPath: string): Unresolved => ({
  photoId, albumPath, reason: 'not-a-stay', candidates: null,
});

describe('reconcile', () => {
  it('drops a doubt raised by one album for a photo another album dated', () => {
    // Membership is many-to-many: 29 749 assets sit in two albums or more. The
    // same photograph brackets in one and fails in the next, and which album
    // the pass walks last must not decide whether it ends up dated.
    expect(reconcile([proposal('a')], [doubt('a', '2002/2002-21 BVI'), doubt('b', '2002/2002-21 BVI')]))
      .toEqual([doubt('b', '2002/2002-21 BVI')]);
  });

  it('keeps one doubt per photo, since the store holds one row per photo', () => {
    const rows = reconcile([], [doubt('a', '2002/2002-21 BVI'), doubt('a', '2002/2002-22 BVI2')]);
    expect(rows).toEqual([doubt('a', '2002/2002-21 BVI')]);
  });
});
