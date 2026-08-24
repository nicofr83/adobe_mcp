import { describe, expect, it } from 'vitest';
import { selectPending } from './build.ts';

describe('selectPending', () => {
  it('skips what the store already knows', () => {
    const all = [{ sha256: 'a', path: '/1.jpg' }, { sha256: 'b', path: '/2.jpg' }];
    expect(selectPending(all, new Set(['a']))).toEqual([{ sha256: 'b', path: '/2.jpg' }]);
  });

  it('keeps one photo per sha256 — duplicate files are one unit of work', () => {
    const all = [
      { sha256: 'a', path: '/1.jpg' },
      { sha256: 'a', path: '/copy/1.jpg' },
      { sha256: 'b', path: '/2.jpg' },
    ];
    expect(selectPending(all, new Set())).toEqual([
      { sha256: 'a', path: '/1.jpg' },
      { sha256: 'b', path: '/2.jpg' },
    ]);
  });

  it('drops photos with no usable sha256', () => {
    const all = [{ sha256: '', path: '/1.jpg' }, { sha256: 'b', path: '/2.jpg' }];
    expect(selectPending(all, new Set())).toEqual([{ sha256: 'b', path: '/2.jpg' }]);
  });
});
