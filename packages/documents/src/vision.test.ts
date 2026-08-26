import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { transcribePage, type VisionClient } from './vision.ts';

let dir: string;
let img: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-test-'));
  img = path.join(dir, 'p001.jpg');
  fs.writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const stub = (reply: string): { client: VisionClient; seen: unknown[] } => {
  const seen: unknown[] = [];
  return {
    seen,
    client: {
      send: async (payload) => { seen.push(payload); return reply; },
    },
  };
};

describe('transcribePage', () => {
  it('sends the image as base64 with its media type and returns the reply', async () => {
    const { client, seen } = stub('Mercredi 4 Août 99.');
    const out = await transcribePage(img, 'transcris', { client });
    expect(out).toBe('Mercredi 4 Août 99.');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      mediaType: 'image/jpeg',
      prompt: 'transcris',
      base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]).toString('base64'),
    });
  });

  it('asks for enough tokens that thinking cannot swallow the whole reply', async () => {
    // Measured on logbook p024: a table page spends ~10 k tokens thinking before
    // it writes a character. At 8 192 the response was truncated inside the
    // thinking block, so the model returned no text block at all and the parser
    // saw an empty string.
    const { client, seen } = stub('{}');
    await transcribePage(img, 'x', { client });
    expect(seen[0]).toMatchObject({ maxTokens: 16000 });
  });

  it('passes an effort level through, so a mode can buy less thinking', async () => {
    const { client, seen } = stub('{}');
    await transcribePage(img, 'x', { client, effort: 'medium' });
    expect(seen[0]).toMatchObject({ effort: 'medium' });
  });

  it('sends no effort when none is asked for, leaving the model at its default', async () => {
    const { client, seen } = stub('{}');
    await transcribePage(img, 'x', { client });
    expect(seen[0]).not.toHaveProperty('effort');
  });

  it('fails loudly on a missing file rather than sending an empty image', async () => {
    const { client } = stub('');
    await expect(transcribePage(path.join(dir, 'nope.jpg'), 'x', { client }))
      .rejects.toThrow(/nope\.jpg/u);
  });

  it('rejects a file type the API will not accept', async () => {
    const bad = path.join(dir, 'p001.tiff');
    fs.writeFileSync(bad, 'x');
    const { client } = stub('');
    await expect(transcribePage(bad, 'x', { client })).rejects.toThrow(/tiff/u);
  });
});
