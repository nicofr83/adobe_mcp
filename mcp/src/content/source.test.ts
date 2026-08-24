import { describe, expect, it } from 'vitest';
import { decodeSource } from './source.ts';

const ORIGINALS = '/vol/lightroom/originals';
const DECODED = '/vol/lightroom/work/raw-decoded';

describe('decodeSource', () => {
  it('reads a jpeg straight from the export', () => {
    expect(decodeSource(`${ORIGINALS}/2019/trip/a.jpg`, ORIGINALS, DECODED))
      .toBe(`${ORIGINALS}/2019/trip/a.jpg`);
  });

  it('redirects a raw file to its pre-decoded png, preserving the relative path', () => {
    expect(decodeSource(`${ORIGINALS}/2013/nans/IMG_1615.CR2`, ORIGINALS, DECODED))
      .toBe(`${DECODED}/2013/nans/IMG_1615.png`);
  });

  it('matches the raw extension case-insensitively', () => {
    expect(decodeSource(`${ORIGINALS}/a/b.cr2`, ORIGINALS, DECODED)).toBe(`${DECODED}/a/b.png`);
  });

  it('refuses video, which this pass does not handle', () => {
    expect(decodeSource(`${ORIGINALS}/a/clip.m4v`, ORIGINALS, DECODED)).toBeNull();
  });

  it('refuses a path outside the export root rather than guessing', () => {
    expect(decodeSource('/elsewhere/a.jpg', ORIGINALS, DECODED)).toBeNull();
  });
});
