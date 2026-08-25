import { describe, expect, it } from 'vitest';
import { rejectUnknownFilters } from './filters.ts';

const SHAPE = { text: 1, inImage: 1, year: 1, limit: 1 };

describe('rejectUnknownFilters', () => {
  it('accepts a call using only known filters', () => {
    expect(rejectUnknownFilters({ text: 'x', year: 1999 }, SHAPE, 'search_photos')).toBeNull();
    expect(rejectUnknownFilters({}, SHAPE, 'search_photos')).toBeNull();
  });

  it('refuses a filter this server does not know', () => {
    // The live incident: a client asked a server that predated `inImage` for text
    // inside photos. zod strips an unknown key on a non-strict object, so no
    // filter was applied and the tool reported all 42 913 photos as matching.
    const message = rejectUnknownFilters({ inImage: 'x', describe: 'a red boat' }, SHAPE, 'search_photos');
    expect(message).not.toBeNull();
    // `describe` is the unknown one; `inImage` is known and must not be blamed.
    // Check the rejected list, not the whole string — the known filters are
    // echoed later in the message and would match a naive contains().
    const rejected = message?.split('does not support: ')[1]?.split('.')[0];
    expect(rejected).toBe('describe');
  });

  it('names every unknown filter, not just the first', () => {
    const message = rejectUnknownFilters({ describe: 'a', similarTo: 1 }, SHAPE, 'search_photos');
    expect(message).toContain('describe');
    expect(message).toContain('similarTo');
  });

  it('lists what it does accept, so the caller can correct itself', () => {
    const message = rejectUnknownFilters({ nope: 1 }, SHAPE, 'timeline');
    expect(message).toContain('timeline');
    expect(message).toContain('text, inImage, year, limit');
  });
});
