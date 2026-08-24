import { describe, expect, it } from 'vitest';
import { ftsCaption } from './content.ts';

describe('ftsCaption', () => {
  it('joins OCR text and colour into one searchable field', () => {
    expect(ftsCaption('250 g de farine', 'yellow')).toBe('250 g de farine yellow');
  });

  it('collapses newlines, which FTS would otherwise keep as-is', () => {
    expect(ftsCaption('ligne un\nligne deux', null)).toBe('ligne un ligne deux');
  });

  it('returns an empty string when there is nothing to say', () => {
    expect(ftsCaption('', null)).toBe('');
  });

  it('caps runaway OCR so one screenshot of a wall of text cannot dominate the index', () => {
    expect(ftsCaption('mot '.repeat(5000), null).length).toBeLessThanOrEqual(4000);
  });
});
