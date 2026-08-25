import fs from 'node:fs';
import path from 'node:path';

/** Formats pre-decoded to 16-bit PNG under `work/raw-decoded/`. */
export const RAW_FORMATS: ReadonlySet<string> = new Set(['cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2', 'pef', 'srw', 'dng']);

/** Formats this pass has no pixels for. */
const VIDEO_FORMATS: ReadonlySet<string> = new Set(['m4v', 'mov', 'mp4', 'avi']);

/**
 * Why a photo yields no file to decode, or the file it yields.
 *
 * The two refusals are distinct problems and must not share a message: `video`
 * is a property of the library, `outside` means the configured export root
 * disagrees with the paths in the index — a misconfiguration that would
 * otherwise be reported to the user as "this JPEG is a video".
 */
export type DecodeSource =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'video' }
  | { readonly kind: 'outside' };

/**
 * The file to open for a photo.
 *
 * Raw originals cost ~0.3 s each to demosaic, so they were decoded once to
 * lossless PNG. Redirecting here means the rest of the pipeline never learns
 * that raw exists.
 *
 * When that PNG is absent the original raw is used instead: `sips` decodes CR2,
 * ORF and DNG natively through ImageIO. Without this fallback a raw photo newly
 * added under `originals/_root/` — the corpus's only permitted change — would be
 * silently unreachable to both the content pass and `get_image`, since nothing
 * in this repository extends `work/raw-decoded/`.
 *
 * `exists` is injected so the path logic stays testable without a filesystem.
 */
export function decodeSource(
  photoPath: string,
  originalsRoot: string,
  rawDecodedRoot: string,
  exists: (candidate: string) => boolean = fs.existsSync,
): DecodeSource {
  const relative = path.relative(originalsRoot, photoPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return { kind: 'outside' };

  const format = path.extname(photoPath).slice(1).toLowerCase();
  if (VIDEO_FORMATS.has(format)) return { kind: 'video' };
  if (!RAW_FORMATS.has(format)) return { kind: 'file', path: photoPath };

  const withoutExtension = relative.slice(0, relative.length - path.extname(relative).length);
  const decoded = path.join(rawDecodedRoot, `${withoutExtension}.png`);
  return { kind: 'file', path: exists(decoded) ? decoded : photoPath };
}
