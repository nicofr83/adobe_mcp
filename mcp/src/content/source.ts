import path from 'node:path';

/** Formats pre-decoded to 16-bit PNG under `work/raw-decoded/`. */
export const RAW_FORMATS: ReadonlySet<string> = new Set(['cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2', 'pef', 'srw', 'dng']);

/** Formats this pass has no pixels for. */
const VIDEO_FORMATS: ReadonlySet<string> = new Set(['m4v', 'mov', 'mp4', 'avi']);

/**
 * The file to open for a photo, or null when there is nothing to decode.
 *
 * Raw originals cost ~0.3 s each to demosaic, so they were decoded once to
 * lossless PNG. Redirecting here means the rest of the pipeline never learns
 * that raw exists.
 */
export function decodeSource(
  photoPath: string,
  originalsRoot: string,
  rawDecodedRoot: string,
): string | null {
  const relative = path.relative(originalsRoot, photoPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;

  const format = path.extname(photoPath).slice(1).toLowerCase();
  if (VIDEO_FORMATS.has(format)) return null;
  if (!RAW_FORMATS.has(format)) return photoPath;

  const withoutExtension = relative.slice(0, relative.length - path.extname(relative).length);
  return path.join(rawDecodedRoot, `${withoutExtension}.png`);
}
