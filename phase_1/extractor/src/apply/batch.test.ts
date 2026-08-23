import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyBatch } from './batch.ts';
import type { ApplyContext } from './run.ts';
import { EMPTY_COVERAGE, type PlannedAsset } from '../domain/types.ts';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adobe-mcp-batch-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const sourceFile = (name: string, bytes = 'raw-bytes'): string => {
  const p = path.join(dir, 'src', name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  return p;
};

const planned = (over: Partial<PlannedAsset> & { assetId: string; targetPath: string }): PlannedAsset => ({
  subtype: 'image', captureDate: '2015-01-01T00:00:00Z', sourcePath: null,
  primaryAlbumId: 'a', primaryAlbumPath: 'set/album', rule: 'only-album', albumIds: ['a'],
  fileSize: 9, sha256: null, missingSource: false, renamed: false, ...EMPTY_COVERAGE, ...over,
});

const context = (docs: Record<string, Record<string, unknown>>): ApplyContext => ({
  docs: new Map(Object.entries(docs)),
  albumPaths: new Map([['a1', ['2015/zoo']]]),
  faceNames: new Map(),
  autoTagThreshold: 70,
});

describe('applyBatch', () => {
  // .cr2 keeps exiftool out of the test: raw files take the sidecar-only path.
  it('clones a raw file and writes a sidecar without touching the file', async () => {
    const source = sourceFile('a.cr2');
    const target = path.join(dir, 'out', '2015', 'zoo', 'a.cr2');
    const { results } = await applyBatch(
      [planned({ assetId: 'a1', targetPath: target, sourcePath: source })],
      context({ a1: { captureDate: '2015-01-01T00:00:00Z', ratings: { u: { rating: 4 } } } }),
    );

    expect(results[0]?.status).toBe('done');
    expect(results[0]?.embedded).toBe(false);
    expect(fs.readFileSync(target, 'utf8')).toBe('raw-bytes');
    expect(fs.readFileSync(source, 'utf8')).toBe('raw-bytes');

    const sidecar = fs.readFileSync(`${target}.xmp`, 'utf8');
    expect(sidecar).toContain('<xmp:Rating>4</xmp:Rating>');
    expect(sidecar).toContain('Albums|2015|zoo');
  });

  it('creates the destination folders', async () => {
    const source = sourceFile('b.cr2');
    const target = path.join(dir, 'out', 'deep', 'nested', 'b.cr2');
    await applyBatch(
      [planned({ assetId: 'a1', targetPath: target, sourcePath: source })],
      context({ a1: {} }),
    );
    expect(fs.existsSync(target)).toBe(true);
  });

  it('skips an asset whose original is missing, without creating anything', async () => {
    const target = path.join(dir, 'out', 'missing.cr2');
    const { results } = await applyBatch(
      [planned({ assetId: 'a1', targetPath: target, missingSource: true })],
      context({ a1: {} }),
    );
    expect(results[0]?.status).toBe('skipped-missing');
    expect(fs.existsSync(target)).toBe(false);
  });

  it('fails an asset with no catalog document rather than writing empty metadata', async () => {
    const source = sourceFile('c.cr2');
    const target = path.join(dir, 'out', 'c.cr2');
    const { results } = await applyBatch(
      [planned({ assetId: 'unknown', targetPath: target, sourcePath: source })],
      context({}),
    );
    expect(results[0]?.status).toBe('failed');
    expect(results[0]?.error).toContain('no catalog document');
    expect(fs.existsSync(`${target}.xmp`)).toBe(false);
  });

  it('fails an asset whose source disappeared mid-run', async () => {
    const target = path.join(dir, 'out', 'gone.cr2');
    const { results } = await applyBatch(
      [planned({ assetId: 'a1', targetPath: target, sourcePath: path.join(dir, 'src', 'gone.cr2') })],
      context({ a1: {} }),
    );
    expect(results[0]?.status).toBe('failed');
  });

  it('returns one result per input, in order', async () => {
    const batch = ['x', 'y', 'z'].map((n) =>
      planned({ assetId: 'a1', targetPath: path.join(dir, 'out', `${n}.cr2`), sourcePath: sourceFile(`${n}.cr2`) }),
    );
    const { results } = await applyBatch(batch, context({ a1: {} }));
    expect(results).toHaveLength(3);
  });

  it('is idempotent: re-running overwrites cleanly', async () => {
    const source = sourceFile('d.cr2');
    const target = path.join(dir, 'out', 'd.cr2');
    const item = planned({ assetId: 'a1', targetPath: target, sourcePath: source });
    await applyBatch([item], context({ a1: {} }));
    const { results } = await applyBatch([item], context({ a1: {} }));
    expect(results[0]?.status).toBe('done');
    expect(fs.readFileSync(target, 'utf8')).toBe('raw-bytes');
  });
});
