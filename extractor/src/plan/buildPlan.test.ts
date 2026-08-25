import { describe, expect, it } from 'vitest';
import { buildPlan, type PlanInput } from './buildPlan.ts';
import { EMPTY_COVERAGE, type AlbumDoc, type AssetDoc, type Membership } from '../domain/types.ts';

const album = (over: Partial<AlbumDoc> & { id: string }): AlbumDoc => ({
  subtype: 'collection', name: over.id, parentId: null,
  hideInOrganize: false, isStory: false, ...over,
});

const asset = (over: Partial<AssetDoc> & { id: string }): AssetDoc => ({
  subtype: 'image', captureDate: '2015-12-30T12:00:00.000+01:00',
  fileName: `${over.id}.jpg`, fileSize: 100, sha256: null, contentType: 'image/jpeg', ...EMPTY_COVERAGE, ...over,
});

const run = (over: Partial<PlanInput>) =>
  buildPlan({
    albums: [], assets: [], memberships: [],
    originalsRoot: '/orig', exportRoot: '/exp', exists: () => true, ...over,
  });

describe('buildPlan', () => {
  const set = album({ id: 's1', name: '2015', subtype: 'collection_set' });
  const zoo = album({ id: 'a1', name: 'zoo', parentId: 's1' });
  const catchAll = album({ id: 'a2', name: 'all pics' });

  it('places a photo under Set/Album', () => {
    const { planned } = run({
      albums: [set, zoo], assets: [asset({ id: 'x' })],
      memberships: [{ albumId: 'a1', assetId: 'x' }],
    });
    expect(planned[0]?.targetPath).toBe('/exp/2015/zoo/x.jpg');
    expect(planned[0]?.primaryAlbumPath).toBe('2015/zoo');
  });

  it('places a root-album photo under _root', () => {
    const { planned } = run({
      albums: [catchAll], assets: [asset({ id: 'x' })],
      memberships: [{ albumId: 'a2', assetId: 'x' }],
    });
    expect(planned[0]?.targetPath).toBe('/exp/_root/all pics/x.jpg');
  });

  it('places an album-less photo under a_deplacer by capture year', () => {
    const { planned } = run({ assets: [asset({ id: 'x' })] });
    expect(planned[0]?.targetPath).toBe('/exp/a_deplacer/2015/x.jpg');
    expect(planned[0]?.rule).toBe('unfiled');
  });

  it('files a photo once even when it belongs to several albums, keeping every membership', () => {
    const { planned } = run({
      albums: [set, zoo, catchAll], assets: [asset({ id: 'x' })],
      memberships: [
        { albumId: 'a2', assetId: 'x' },
        { albumId: 'a1', assetId: 'x' },
      ],
    });
    expect(planned).toHaveLength(1);
    expect(planned[0]?.targetPath).toBe('/exp/2015/zoo/x.jpg');
    expect(planned[0]?.rule).toBe('nested-over-root');
    expect([...(planned[0]?.albumIds ?? [])].sort()).toEqual(['a1', 'a2']);
  });

  it('renames colliding file names inside one folder', () => {
    const { planned } = run({
      albums: [set, zoo],
      assets: [asset({ id: 'a', fileName: 'IMG.jpg' }), asset({ id: 'b', fileName: 'IMG.jpg' })],
      memberships: [
        { albumId: 'a1', assetId: 'a' },
        { albumId: 'a1', assetId: 'b' },
      ],
    });
    const targets = planned.map((p) => p.targetPath).sort();
    expect(targets).toEqual(['/exp/2015/zoo/IMG.jpg', '/exp/2015/zoo/IMG_2.jpg']);
  });

  it('leaves identical file names alone when they land in different folders', () => {
    const other = album({ id: 'a3', name: 'beach', parentId: 's1' });
    const { planned } = run({
      albums: [set, zoo, other],
      assets: [asset({ id: 'a', fileName: 'IMG.jpg' }), asset({ id: 'b', fileName: 'IMG.jpg' })],
      memberships: [
        { albumId: 'a1', assetId: 'a' },
        { albumId: 'a3', assetId: 'b' },
      ],
    });
    expect(planned.map((p) => p.targetPath).sort())
      .toEqual(['/exp/2015/beach/IMG.jpg', '/exp/2015/zoo/IMG.jpg']);
  });

  it('resolves the source path from the capture date', () => {
    const { planned } = run({ assets: [asset({ id: 'x', fileName: 'IMG.jpg' })] });
    expect(planned[0]?.sourcePath).toBe('/orig/2015/2015-12-30/IMG.jpg');
  });

  it('flags an asset whose original is not on disk', () => {
    const { planned } = run({ assets: [asset({ id: 'x' })], exists: () => false });
    expect(planned[0]?.missingSource).toBe(true);
  });

  it('flags an asset with no resolvable source path', () => {
    const { planned } = run({ assets: [asset({ id: 'x', captureDate: null })] });
    expect(planned[0]?.sourcePath).toBeNull();
    expect(planned[0]?.missingSource).toBe(true);
  });

  it('ignores Lightroom-generated topics when filing', () => {
    const topic = album({ id: 'tp', name: 'Beaches', subtype: 'topic' });
    const { planned } = run({
      albums: [topic], assets: [asset({ id: 'x' })],
      memberships: [{ albumId: 'tp', assetId: 'x' }],
    });
    expect(planned[0]?.rule).toBe('unfiled');
    expect(planned[0]?.albumIds).toEqual([]);
  });

  it('files a hidden album like any other, since the person hid it themselves', () => {
    const hidden = album({ id: 'h', name: '1970 -> 1979', hideInOrganize: true });
    const { planned } = run({
      albums: [hidden], assets: [asset({ id: 'x' })],
      memberships: [{ albumId: 'h', assetId: 'x' }],
    });
    expect(planned[0]?.targetPath).toBe('/exp/_root/1970 -> 1979/x.jpg');
    expect(planned[0]?.albumIds).toEqual(['h']);
  });

  it('includes videos alongside images', () => {
    const { planned } = run({
      assets: [asset({ id: 'v', subtype: 'video', fileName: 'clip.m4v' })],
    });
    expect(planned[0]?.subtype).toBe('video');
    expect(planned[0]?.targetPath).toBe('/exp/a_deplacer/2015/clip.m4v');
  });

  it('produces an identical plan when the inputs are shuffled', () => {
    const albums = [set, zoo, catchAll];
    const assets = [
      asset({ id: 'a', fileName: 'IMG.jpg' }),
      asset({ id: 'b', fileName: 'IMG.jpg' }),
      asset({ id: 'c', fileName: 'IMG.jpg' }),
    ];
    const memberships: Membership[] = [
      { albumId: 'a1', assetId: 'a' },
      { albumId: 'a1', assetId: 'b' },
      { albumId: 'a1', assetId: 'c' },
    ];
    const forward = run({ albums, assets, memberships }).planned;
    const shuffled = run({
      albums: [...albums].reverse(),
      assets: [...assets].reverse(),
      memberships: [...memberships].reverse(),
    }).planned;
    expect(forward).toEqual(shuffled);
  });
});

describe('rename tracking', () => {
  const set = album({ id: 's1', name: '2015', subtype: 'collection_set' });
  const zoo = album({ id: 'a1', name: 'zoo', parentId: 's1' });

  it('marks only the file that actually changed name', () => {
    const { planned } = run({
      albums: [set, zoo],
      assets: [asset({ id: 'a', fileName: 'IMG.jpg' }), asset({ id: 'b', fileName: 'IMG.jpg' })],
      memberships: [
        { albumId: 'a1', assetId: 'a' },
        { albumId: 'a1', assetId: 'b' },
      ],
    });
    expect(planned.filter((p) => p.renamed)).toHaveLength(1);
  });

  it('does not mistake a digit suffix in the original name for a rename', () => {
    const { planned } = run({ assets: [asset({ id: 'x', fileName: 'IMG_1349.jpg' })] });
    expect(planned[0]?.renamed).toBe(false);
    expect(planned[0]?.targetPath.endsWith('IMG_1349.jpg')).toBe(true);
  });
});
