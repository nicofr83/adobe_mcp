import { describe, expect, it } from 'vitest';
import { selectSample } from './run.ts';
import { usesSidecarOnly } from './files.ts';
import { EMPTY_COVERAGE, type PlannedAsset } from '../domain/types.ts';

const planned = (over: Partial<PlannedAsset> & { assetId: string; targetPath: string }): PlannedAsset => ({
  subtype: 'image', captureDate: '2015-01-01T00:00:00Z', sourcePath: '/src/x',
  primaryAlbumId: 'a', primaryAlbumPath: 'set/album', rule: 'only-album', albumIds: ['a'],
  fileSize: 1, sha256: null, missingSource: false, renamed: false, ...EMPTY_COVERAGE, ...over,
});

const folderOf = (n: number, prefix: string, ext: string): PlannedAsset[] =>
  Array.from({ length: n }, (_, i) =>
    planned({ assetId: `${prefix}${i}`, targetPath: `/exp/${prefix}/f${i}${ext}` }),
  );

describe('usesSidecarOnly', () => {
  it('is true for proprietary raw formats', () => {
    expect(usesSidecarOnly('/a/b.CR2')).toBe(true);
    expect(usesSidecarOnly('/a/b.orf')).toBe(true);
  });

  it('is false where Lightroom Classic ignores sidecars', () => {
    for (const p of ['/a/b.jpg', '/a/b.HEIC', '/a/b.png', '/a/b.dng', '/a/b.tif']) {
      expect(usesSidecarOnly(p)).toBe(false);
    }
  });
});

describe('selectSample', () => {
  it('returns nothing when no folder is big enough', () => {
    expect(selectSample(folderOf(3, 'tiny', '.jpg'), 50).assets).toEqual([]);
  });

  it('prefers metadata coverage over format variety', () => {
    const varied = [
      ...folderOf(15, 'varied', '.jpg'),
      planned({ assetId: 'v1', targetPath: '/exp/varied/a.png' }),
      planned({ assetId: 'v2', targetPath: '/exp/varied/b.tif' }),
      planned({ assetId: 'v3', targetPath: '/exp/varied/c.heic' }),
    ];
    const rich = folderOf(15, 'rich', '.jpg').map((a, i) =>
      i === 0 ? { ...a, hasRating: true, hasGps: true, hasFaces: true, hasKeywords: true } : a,
    );
    expect(selectSample([...varied, ...rich], 20).folder).toBe('/exp/rich');
  });

  it('prefers the folder with the most format variety when coverage ties', () => {
    const plain = folderOf(50, 'plain', '.jpg');
    const mixed = [
      ...folderOf(20, 'mixed', '.jpg'),
      planned({ assetId: 'm-raw', targetPath: '/exp/mixed/r.CR2' }),
      planned({ assetId: 'm-heic', targetPath: '/exp/mixed/h.HEIC' }),
      planned({ assetId: 'm-png', targetPath: '/exp/mixed/p.png' }),
    ];
    expect(selectSample([...plain, ...mixed], 50).folder).toBe('/exp/mixed');
  });

  it('never drops a raw file to respect the limit', () => {
    const assets = [
      ...folderOf(40, 'mix', '.jpg'),
      planned({ assetId: 'z-raw1', targetPath: '/exp/mix/a.CR2' }),
      planned({ assetId: 'z-raw2', targetPath: '/exp/mix/b.CR2' }),
    ];
    const sample = selectSample(assets, 10);
    expect(sample.assets).toHaveLength(10);
    expect(sample.assets.filter((a) => usesSidecarOnly(a.targetPath))).toHaveLength(2);
  });

  it('skips assets whose original is missing', () => {
    const assets = folderOf(20, 'f', '.jpg').map((a, i) =>
      i < 15 ? { ...a, missingSource: true } : a,
    );
    expect(selectSample(assets, 50).assets.every((a) => !a.missingSource)).toBe(true);
  });

  it('is deterministic across runs', () => {
    const assets = [...folderOf(30, 'a', '.jpg'), ...folderOf(30, 'b', '.jpg')];
    expect(selectSample(assets, 20)).toEqual(selectSample([...assets].reverse(), 20));
  });
});

describe('folder filter', () => {
  it('restricts the choice to matching folders', () => {
    const assets = [
      ...folderOf(30, 'rich', '.jpg').map((a) => ({ ...a, hasRating: true, hasGps: true })),
      ...folderOf(12, 'raws', '.CR2'),
    ];
    expect(selectSample(assets, 20).folder).toBe('/exp/rich');
    expect(selectSample(assets, 20, 'raws').folder).toBe('/exp/raws');
  });

  it('accepts a small folder when explicitly targeted', () => {
    const assets = folderOf(3, 'tiny', '.CR2');
    expect(selectSample(assets, 50).assets).toEqual([]);
    expect(selectSample(assets, 50, 'tiny').assets).toHaveLength(3);
  });
});
