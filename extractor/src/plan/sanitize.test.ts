import { describe, expect, it } from 'vitest';
import { makeUniqueFileName, makeUniqueName, sanitizeName } from './sanitize.ts';

describe('sanitizeName', () => {
  it('replaces the colon Finder renders as a slash', () => {
    expect(sanitizeName('2 August 2022 21:25', 'x')).toBe('2 August 2022 21-25');
  });

  it('replaces slashes', () => expect(sanitizeName('a/b', 'x')).toBe('a-b'));

  it('strips trailing dots and spaces', () => {
    expect(sanitizeName('album. ', 'x')).toBe('album');
  });

  it('falls back when nothing survives', () => {
    expect(sanitizeName('...', 'album-id')).toBe('album-id');
    expect(sanitizeName('', 'album-id')).toBe('album-id');
  });

  it('leaves accented names alone', () => {
    expect(sanitizeName('Noel a Crespieres', 'x')).toBe('Noel a Crespieres');
  });
});

describe('makeUniqueName', () => {
  it('returns the name when free', () => {
    expect(makeUniqueName(new Set(), 'Paris')).toBe('Paris');
  });

  it('suffixes collisions in order', () => {
    const taken = new Set<string>();
    expect(makeUniqueName(taken, 'Paris')).toBe('Paris');
    expect(makeUniqueName(taken, 'Paris')).toBe('Paris (2)');
    expect(makeUniqueName(taken, 'Paris')).toBe('Paris (3)');
  });
});

describe('makeUniqueFileName', () => {
  it('inserts the suffix before the extension', () => {
    const taken = new Set<string>();
    expect(makeUniqueFileName(taken, 'IMG_1.jpg')).toBe('IMG_1.jpg');
    expect(makeUniqueFileName(taken, 'IMG_1.jpg')).toBe('IMG_1_2.jpg');
  });

  it('treats names case-insensitively, as APFS does by default', () => {
    const taken = new Set<string>();
    makeUniqueFileName(taken, 'IMG_1.JPG');
    expect(makeUniqueFileName(taken, 'img_1.jpg')).toBe('img_1_2.jpg');
  });

  it('handles a name with no extension', () => {
    const taken = new Set<string>();
    makeUniqueFileName(taken, 'README');
    expect(makeUniqueFileName(taken, 'README')).toBe('README_2');
  });
});
