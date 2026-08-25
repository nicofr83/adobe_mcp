import { describe, expect, it } from 'vitest';
import { decodeSource } from './source.ts';

const ORIGINALS = '/vol/lightroom/originals';
const DECODED = '/vol/lightroom/work/raw-decoded';

/** Every pre-decoded PNG is present; the default for the paths that have one. */
const present = (): boolean => true;
/** Nothing has been pre-decoded — the state of a newly imported raw photo. */
const absent = (): boolean => false;

describe('decodeSource', () => {
  it('reads a jpeg straight from the export', () => {
    expect(decodeSource(`${ORIGINALS}/2019/trip/a.jpg`, ORIGINALS, DECODED, present))
      .toEqual({ kind: 'file', path: `${ORIGINALS}/2019/trip/a.jpg` });
  });

  it('redirects a raw file to its pre-decoded png, preserving the relative path', () => {
    expect(decodeSource(`${ORIGINALS}/2013/nans/IMG_1615.CR2`, ORIGINALS, DECODED, present))
      .toEqual({ kind: 'file', path: `${DECODED}/2013/nans/IMG_1615.png` });
  });

  it('matches the raw extension case-insensitively', () => {
    expect(decodeSource(`${ORIGINALS}/a/b.cr2`, ORIGINALS, DECODED, present))
      .toEqual({ kind: 'file', path: `${DECODED}/a/b.png` });
  });

  it('falls back to the original raw when no png was pre-decoded', () => {
    // sips decodes CR2 natively; a raw newly added under _root/ has no PNG yet,
    // and pointing at a file that does not exist would lose the photo entirely.
    expect(decodeSource(`${ORIGINALS}/_root/new/DSC_0001.NEF`, ORIGINALS, DECODED, absent))
      .toEqual({ kind: 'file', path: `${ORIGINALS}/_root/new/DSC_0001.NEF` });
  });

  it('never consults the filesystem for a non-raw file', () => {
    const asked: string[] = [];
    decodeSource(`${ORIGINALS}/a/b.jpg`, ORIGINALS, DECODED, (c) => (asked.push(c), true));
    expect(asked).toEqual([]);
  });

  it('refuses video, which this pass does not handle', () => {
    expect(decodeSource(`${ORIGINALS}/a/clip.m4v`, ORIGINALS, DECODED, present))
      .toEqual({ kind: 'video' });
  });

  it('reports a path outside the export root as its own problem, not as video', () => {
    // Collapsing the two would report a misconfigured export root as "this jpeg
    // is a video", sending the reader after the wrong bug.
    expect(decodeSource('/elsewhere/a.jpg', ORIGINALS, DECODED, present))
      .toEqual({ kind: 'outside' });
  });
});
