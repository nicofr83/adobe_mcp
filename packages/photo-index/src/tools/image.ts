import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { decodeSource } from '../content/source.ts';

const run = promisify(execFile);

export interface ImageResult {
  readonly base64: string;
  readonly mimeType: string;
}

/**
 * Returns a downscaled render of a photo.
 *
 * Raw is not the problem it was assumed to be: `sips` decodes CR2, ORF and DNG
 * through ImageIO, and every raw original in this library is already decoded to
 * lossless PNG under `work/raw-decoded/` (see `decodeSource`). Only video has no
 * still to render. Never the original: they reach 40 MB here, and a base64 payload
 * of one would fill the context for no gain. Results are cached because
 * re-rendering the same photo is pure waste.
 */
export async function renderImage(
  photoPath: string,
  maxEdge: number,
  cacheDir: string,
  rawDecodedRoot: string,
  originalsRoot: string,
): Promise<ImageResult> {
  const resolved = decodeSource(photoPath, originalsRoot, rawDecodedRoot);
  if (resolved.kind === 'video') {
    throw new Error(
      `Cannot render ${path.extname(photoPath)} — video has no still to render. The path is still usable.`,
    );
  }
  if (resolved.kind === 'outside') {
    // Not a property of the photo: the configured export root disagrees with the
    // paths in the index. Saying "video" here would send the reader after the
    // wrong bug, and in this state every photo fails the same way.
    throw new Error(
      `${photoPath} is outside the export root ${originalsRoot} — check the configured target.`,
    );
  }
  const source = resolved.path;
  if (!fs.existsSync(source)) throw new Error(`File not found: ${source}`);

  const edge = Math.min(Math.max(maxEdge, 64), 2048);
  const key = crypto.createHash('sha256').update(`${source}|${edge}`).digest('hex').slice(0, 32);
  const cached = path.join(cacheDir, `${key}.jpg`);

  if (!fs.existsSync(cached)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    await run('sips', [
      '-s', 'format', 'jpeg',
      '-s', 'formatOptions', '70',
      '-Z', String(edge),
      source,
      '--out', cached,
    ]);
  }

  return { base64: fs.readFileSync(cached).toString('base64'), mimeType: 'image/jpeg' };
}
