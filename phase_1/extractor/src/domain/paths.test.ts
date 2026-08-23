import { describe, expect, it } from 'vitest';
import { captureYear, resolveOriginalPath } from './paths.ts';
import { EMPTY_COVERAGE, type AssetDoc } from './types.ts';

const asset = (over: Partial<AssetDoc>): AssetDoc => ({
  id: 'a', subtype: 'image', captureDate: '2024-11-29T10:00:00.000+02:00',
  fileName: 'IMG_1349.jpg', fileSize: 1, sha256: null, contentType: null, ...EMPTY_COVERAGE, ...over,
});

describe('resolveOriginalPath', () => {
  it('builds root/YYYY/YYYY-MM-DD/fileName', () => {
    expect(resolveOriginalPath('/o', asset({}))).toBe('/o/2024/2024-11-29/IMG_1349.jpg');
  });

  it('keeps the stored offset instead of shifting to UTC', () => {
    // 00:30 at +02:00 is the previous day in UTC; the folder must stay 2024-11-29.
    const late = asset({ captureDate: '2024-11-29T00:30:00.000+02:00' });
    expect(resolveOriginalPath('/o', late)).toBe('/o/2024/2024-11-29/IMG_1349.jpg');
  });

  it('returns null when the date or file name is missing', () => {
    expect(resolveOriginalPath('/o', asset({ captureDate: null }))).toBeNull();
    expect(resolveOriginalPath('/o', asset({ fileName: null }))).toBeNull();
  });

  it('returns null for a malformed date', () => {
    expect(resolveOriginalPath('/o', asset({ captureDate: 'never' }))).toBeNull();
  });
});

describe('captureYear', () => {
  it('extracts the year', () => expect(captureYear('1987-04-02T00:00:00Z')).toBe('1987'));
  it('falls back to 0000', () => {
    expect(captureYear(null)).toBe('0000');
    expect(captureYear('bogus')).toBe('0000');
  });
});
