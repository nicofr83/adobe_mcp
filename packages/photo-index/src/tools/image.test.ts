import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderImage } from './image.ts';

describe('renderImage', () => {
  it('renders a raw photo from its pre-decoded png instead of refusing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
    const originals = path.join(root, 'originals');
    const decoded = path.join(root, 'raw-decoded');
    fs.mkdirSync(path.join(originals, 'a'), { recursive: true });
    fs.mkdirSync(path.join(decoded, 'a'), { recursive: true });

    // A real 2x2 png, so sips has something it can actually resize.
    fs.writeFileSync(path.join(originals, 'a', 'x.CR2'), 'not a real raw');
    fs.writeFileSync(
      path.join(decoded, 'a', 'x.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP8z4APMOGVHVbSAM0eAROJ1p0mAAAAAElFTkSuQmCC',
        'base64',
      ),
    );

    const result = await renderImage(
      path.join(originals, 'a', 'x.CR2'), 64, path.join(root, 'cache'), decoded, originals,
    );
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.base64.length).toBeGreaterThan(0);
  });

  it('still refuses a video, which has no still to render', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
    const originals = path.join(root, 'originals');
    fs.mkdirSync(originals, { recursive: true });
    fs.writeFileSync(path.join(originals, 'c.m4v'), 'x');

    await expect(
      renderImage(path.join(originals, 'c.m4v'), 64, path.join(root, 'cache'), root, originals),
    ).rejects.toThrow(/video|cannot/iu);
  });
});
