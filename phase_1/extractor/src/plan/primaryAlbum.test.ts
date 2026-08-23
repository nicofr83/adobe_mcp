import { describe, expect, it } from 'vitest';
import { choosePrimaryAlbum, isUserAlbum, type AlbumStats } from './primaryAlbum.ts';
import type { AlbumDoc } from '../domain/types.ts';

const album = (over: Partial<AlbumDoc> & { id: string }): AlbumDoc => ({
  subtype: 'collection', name: over.id, parentId: null,
  hideInOrganize: false, isStory: false, ...over,
});

const stat = (a: AlbumDoc, size = 10): AlbumStats => ({ album: a, size });

describe('isUserAlbum', () => {
  it('accepts a plain collection', () => {
    expect(isUserAlbum(album({ id: 'a' }))).toBe(true);
  });

  it('rejects sets and the subtypes Lightroom generates', () => {
    expect(isUserAlbum(album({ id: 'a', subtype: 'collection_set' }))).toBe(false);
    expect(isUserAlbum(album({ id: 'a', subtype: 'topic' }))).toBe(false);
    expect(isUserAlbum(album({ id: 'a', subtype: 'cluster' }))).toBe(false);
  });

  it('keeps albums the person merely hid or attached a story to', () => {
    // Excluding these dropped 23 878 real memberships, e.g. "1970 -> 1979".
    expect(isUserAlbum(album({ id: 'a', isStory: true }))).toBe(true);
    expect(isUserAlbum(album({ id: 'a', hideInOrganize: true }))).toBe(true);
  });
});

describe('choosePrimaryAlbum', () => {
  it('files an asset with no user album as unfiled', () => {
    expect(choosePrimaryAlbum([])).toEqual({ albumId: null, rule: 'unfiled' });
  });

  it('ignores generated albums when deciding', () => {
    const generated = stat(album({ id: 'topic', subtype: 'topic' }));
    expect(choosePrimaryAlbum([generated])).toEqual({ albumId: null, rule: 'unfiled' });
  });

  it('takes the only candidate', () => {
    expect(choosePrimaryAlbum([stat(album({ id: 'solo' }))]))
      .toEqual({ albumId: 'solo', rule: 'only-album' });
  });

  it('prefers a nested album over a root catch-all', () => {
    const catchAll = stat(album({ id: 'all pics' }), 22920);
    const nested = stat(album({ id: 'trip', parentId: 'set-2002' }), 40);
    expect(choosePrimaryAlbum([catchAll, nested]))
      .toEqual({ albumId: 'trip', rule: 'nested-over-root' });
  });

  it('prefers the smallest album when several are nested', () => {
    const big = stat(album({ id: 'year', parentId: 's' }), 500);
    const small = stat(album({ id: 'day', parentId: 's' }), 12);
    expect(choosePrimaryAlbum([big, small]))
      .toEqual({ albumId: 'day', rule: 'smallest-album' });
  });

  it('prefers the smallest album when none are nested', () => {
    const big = stat(album({ id: 'all pics' }), 22920);
    const small = stat(album({ id: 'Perso' }), 2);
    expect(choosePrimaryAlbum([big, small]))
      .toEqual({ albumId: 'Perso', rule: 'smallest-album' });
  });

  it('breaks a size tie by name, then by id', () => {
    const b = stat(album({ id: 'id-b', name: 'Bravo', parentId: 's' }), 5);
    const a = stat(album({ id: 'id-a', name: 'Alpha', parentId: 's' }), 5);
    expect(choosePrimaryAlbum([b, a])).toEqual({ albumId: 'id-a', rule: 'name-order' });

    const dupA = stat(album({ id: 'id-z', name: 'Same', parentId: 's' }), 5);
    const dupB = stat(album({ id: 'id-c', name: 'Same', parentId: 's' }), 5);
    expect(choosePrimaryAlbum([dupA, dupB])).toEqual({ albumId: 'id-c', rule: 'name-order' });
  });

  it('is independent of input order', () => {
    const pool = [
      stat(album({ id: 'root' }), 3),
      stat(album({ id: 'n1', parentId: 's' }), 7),
      stat(album({ id: 'n2', parentId: 's' }), 7),
    ];
    const forward = choosePrimaryAlbum(pool);
    const reversed = choosePrimaryAlbum([...pool].reverse());
    expect(forward).toEqual(reversed);
  });

  it('never returns a root album when exactly one nested album exists, even if larger', () => {
    const tinyRoot = stat(album({ id: 'Importants' }), 4);
    const bigNested = stat(album({ id: 'summer', parentId: 's' }), 900);
    expect(choosePrimaryAlbum([tinyRoot, bigNested]))
      .toEqual({ albumId: 'summer', rule: 'nested-over-root' });
  });
});
