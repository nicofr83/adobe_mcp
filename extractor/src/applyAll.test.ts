import { describe, expect, it } from 'vitest';
import { isAlreadyApplied } from './applyAll.ts';
import type { ApplyResult } from './apply/run.ts';
import type { PlannedAsset } from './domain/types.ts';

const planned = (targetPath: string): PlannedAsset => ({
  assetId: 'a1', subtype: 'image', captureDate: null, sourcePath: '/cache/a1.jpg',
  targetPath, primaryAlbumId: null, primaryAlbumPath: null, rule: 'only-album',
  albumIds: [], fileSize: 1, sha256: null, missingSource: false, renamed: false,
  covered: true, coveredBy: [],
} as unknown as PlannedAsset);

const done = (targetPath: string, status: ApplyResult['status'] = 'done'): ApplyResult =>
  ({ assetId: 'a1', targetPath, embedded: true, bytes: 1, status } as ApplyResult);

describe('isAlreadyApplied', () => {
  it('is not done when the plan now wants the asset somewhere else', () => {
    // The whole point. A re-plan after the cloud hierarchy was reorganised keeps
    // every assetId and changes the folder; comparing ids alone reports the work
    // as finished and creates none of the renamed folders.
    expect(isAlreadyApplied(done('/originals/2004 to check/2004-73 - maroc 2004/a.jpg'),
      planned('/originals/2004 to check/2004-09-maroc avec Hugo/a.jpg'), false)).toBe(false);
  });

  it('is done when the asset is already at the path the plan wants', () => {
    expect(isAlreadyApplied(done('/originals/x/a.jpg'), planned('/originals/x/a.jpg'), false))
      .toBe(true);
  });

  it('is not done when nothing was recorded for it', () => {
    expect(isAlreadyApplied(undefined, planned('/originals/x/a.jpg'), false)).toBe(false);
  });

  it('leaves a failure alone unless the run asks for retries', () => {
    const failed = done('/originals/x/a.jpg', 'failed');
    expect(isAlreadyApplied(failed, planned('/originals/x/a.jpg'), false)).toBe(true);
    expect(isAlreadyApplied(failed, planned('/originals/x/a.jpg'), true)).toBe(false);
  });

  it('does not retry an asset whose source was missing', () => {
    // A missing source is not a failure to retry: the original is not in the
    // local cache, and running again does not download it.
    const skipped = done('/originals/x/a.jpg', 'skipped-missing');
    expect(isAlreadyApplied(skipped, planned('/originals/x/a.jpg'), true)).toBe(true);
  });
});
