import path from 'node:path';
import type { AssetDoc } from './types.ts';

/**
 * Lightroom stores originals under `<root>/YYYY/YYYY-MM-DD/<fileName>`, where the
 * date comes from `captureDate` **in its stored offset**. Converting to UTC first
 * shifts photos taken near midnight into the wrong folder.
 */
export function resolveOriginalPath(root: string, asset: AssetDoc): string | null {
  const { captureDate, fileName } = asset;
  if (!captureDate || !fileName) return null;
  const day = captureDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return path.join(root, day.slice(0, 4), day, fileName);
}

/** Capture year, used to file assets that belong to no user album. */
export function captureYear(captureDate: string | null): string {
  const year = captureDate?.slice(0, 4) ?? '';
  return /^\d{4}$/.test(year) ? year : '0000';
}
