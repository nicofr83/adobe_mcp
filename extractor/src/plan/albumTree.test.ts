import { describe, expect, it } from 'vitest';
import { buildAlbumTree } from './albumTree.ts';
import type { AlbumDoc } from '../domain/types.ts';

const album = (over: Partial<AlbumDoc> & { id: string }): AlbumDoc => ({
  subtype: 'collection', name: over.id, parentId: null,
  hideInOrganize: false, isStory: false, ...over,
});

describe('buildAlbumTree', () => {
  it('gives a root album one segment', () => {
    const tree = buildAlbumTree([album({ id: 'a', name: 'Perso' })]);
    expect(tree.get('a')?.segments).toEqual(['Perso']);
    expect(tree.get('a')?.cloudPath).toBe('Perso');
  });

  it('nests an album under its set', () => {
    const tree = buildAlbumTree([
      album({ id: 's', name: '2015', subtype: 'collection_set' }),
      album({ id: 'a', name: 'zoo', parentId: 's' }),
    ]);
    expect(tree.get('a')?.segments).toEqual(['2015', 'zoo']);
    expect(tree.get('a')?.cloudPath).toBe('2015/zoo');
  });

  it('follows sets nested deeper than two levels', () => {
    const tree = buildAlbumTree([
      album({ id: 's1', name: 'top', subtype: 'collection_set' }),
      album({ id: 's2', name: 'mid', subtype: 'collection_set', parentId: 's1' }),
      album({ id: 'a', name: 'leaf', parentId: 's2' }),
    ]);
    expect(tree.get('a')?.segments).toEqual(['top', 'mid', 'leaf']);
  });

  it('sanitizes names into segments', () => {
    const tree = buildAlbumTree([album({ id: 'a', name: '2 August 2022 21:25' })]);
    expect(tree.get('a')?.segments).toEqual(['2 August 2022 21-25']);
    expect(tree.get('a')?.cloudPath).toBe('2 August 2022 21:25');
  });

  it('disambiguates two albums sharing a name under the same parent', () => {
    const tree = buildAlbumTree([
      album({ id: 'id-a', name: 'juillet' }),
      album({ id: 'id-b', name: 'juillet' }),
    ]);
    const names = [tree.get('id-a')?.segments[0], tree.get('id-b')?.segments[0]];
    expect(new Set(names).size).toBe(2);
    expect(names).toContain('juillet');
    expect(names).toContain('juillet (2)');
  });

  it('lets the same name coexist under different parents', () => {
    const tree = buildAlbumTree([
      album({ id: 's1', name: '2014', subtype: 'collection_set' }),
      album({ id: 's2', name: '2015', subtype: 'collection_set' }),
      album({ id: 'a', name: 'zoo', parentId: 's1' }),
      album({ id: 'b', name: 'zoo', parentId: 's2' }),
    ]);
    expect(tree.get('a')?.segments).toEqual(['2014', 'zoo']);
    expect(tree.get('b')?.segments).toEqual(['2015', 'zoo']);
  });

  it('produces the same tree regardless of input order', () => {
    const albums = [
      album({ id: 's', name: '2015', subtype: 'collection_set' }),
      album({ id: 'id-b', name: 'dup', parentId: 's' }),
      album({ id: 'id-a', name: 'dup', parentId: 's' }),
    ];
    const forward = buildAlbumTree(albums);
    const reversed = buildAlbumTree([...albums].reverse());
    for (const id of ['id-a', 'id-b']) {
      expect(forward.get(id)?.segments).toEqual(reversed.get(id)?.segments);
    }
  });

  it('survives a parent cycle instead of looping forever', () => {
    const tree = buildAlbumTree([
      album({ id: 'a', name: 'A', parentId: 'b' }),
      album({ id: 'b', name: 'B', parentId: 'a' }),
    ]);
    expect(tree.get('a')?.segments.length).toBeLessThanOrEqual(2);
  });

  it('falls back to the id when a name sanitizes to nothing', () => {
    const tree = buildAlbumTree([album({ id: 'abc123', name: '...' })]);
    expect(tree.get('abc123')?.segments).toEqual(['abc123']);
  });
});
