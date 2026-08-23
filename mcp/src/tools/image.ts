import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Formats `sips` cannot decode; there is no point trying. */
const UNSUPPORTED = new Set(['cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2', 'pef', 'srw']);

export interface ImageResult {
  readonly base64: string;
  readonly mimeType: string;
}

/**
 * Returns a downscaled render of a photo.
 *
 * Never the original: they reach 40 MB here, and a base64 payload of one would fill
 * the context for no gain. `sips` ships with macOS, so this needs no image library,
 * and results are cached because re-rendering the same photo is pure waste.
 */
export async function renderImage(
  photoPath: string,
  maxEdge: number,
  cacheDir: string,
): Promise<ImageResult> {
  if (!fs.existsSync(photoPath)) throw new Error(`File not found: ${photoPath}`);

  const format = path.extname(photoPath).slice(1).toLowerCase();
  if (UNSUPPORTED.has(format)) {
    throw new Error(
      `Cannot render ${format.toUpperCase()} — macOS sips does not decode proprietary raw. ` +
        'The file path is still usable.',
    );
  }

  const edge = Math.min(Math.max(maxEdge, 64), 2048);
  const key = crypto.createHash('sha256').update(`${photoPath}|${edge}`).digest('hex').slice(0, 32);
  const cached = path.join(cacheDir, `${key}.jpg`);

  if (!fs.existsSync(cached)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    await run('sips', [
      '-s', 'format', 'jpeg',
      '-s', 'formatOptions', '70',
      '-Z', String(edge),
      photoPath,
      '--out', cached,
    ]);
  }

  return { base64: fs.readFileSync(cached).toString('base64'), mimeType: 'image/jpeg' };
}
