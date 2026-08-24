import { describe, expect, it } from 'vitest';
import { colorName, parsePassLine } from './pass.ts';

describe('parsePassLine', () => {
  it('reads a success line, keeping dhash as a 64-bit value', () => {
    const result = parsePassLine(
      '{"ok":true,"ocr":"250 g de farine","lang":"fr","blocks":2,"dhash":"ff00ff00ff00ff00","r":200,"g":180,"b":40}',
    );
    expect(result).toEqual({
      ok: true, ocr: '250 g de farine', lang: 'fr', blocks: 2,
      dhash: 0xff00ff00ff00ff00n, r: 200, g: 180, b: 40,
    });
  });

  it('reads a failure line', () => {
    expect(parsePassLine('{"ok":false,"error":"cannot decode"}'))
      .toEqual({ ok: false, error: 'cannot decode' });
  });

  it('turns garbage into a failure rather than throwing', () => {
    const result = parsePassLine('not json');
    expect(result.ok).toBe(false);
  });

  it('treats a null lang as absent', () => {
    const result = parsePassLine('{"ok":true,"ocr":"","lang":null,"blocks":0,"dhash":"0","r":1,"g":2,"b":3}');
    expect(result).toMatchObject({ ok: true, lang: null, dhash: 0n });
  });
});

describe('colorName', () => {
  it('names a saturated hue', () => {
    expect(colorName(220, 190, 40)).toBe('yellow');
    expect(colorName(30, 60, 180)).toBe('blue');
  });

  it('names low saturation by lightness, not hue', () => {
    expect(colorName(250, 250, 250)).toBe('white');
    expect(colorName(10, 10, 12)).toBe('black');
    expect(colorName(128, 130, 127)).toBe('grey');
  });
});
