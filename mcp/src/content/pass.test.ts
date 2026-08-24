import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { colorName, ContentPass, parsePassLine } from './pass.ts';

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

// ContentPass drives a real child process, so these tests spawn tiny standalone
// node scripts that speak the contentpass line protocol instead of mocking
// child_process — the bugs this covers (a hang after death, a missed timeout)
// only show up against a real stream and a real event loop.
const fixtureDirs: string[] = [];
afterAll(() => {
  for (const dir of fixtureDirs) rmSync(dir, { recursive: true, force: true });
});

function fakeHelper(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'contentpass-test-'));
  fixtureDirs.push(dir);
  const script = join(dir, 'fake-helper.mjs');
  writeFileSync(script, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(script, 0o755);
  return script;
}

const OK_LINE = '{"ok":true,"ocr":"hi","lang":null,"blocks":0,"dhash":"1","r":1,"g":2,"b":3}';

describe('ContentPass', () => {
  it('round-trips a request through a real child process', async () => {
    const helper = new ContentPass(fakeHelper(`
      import readline from 'node:readline';
      readline.createInterface({ input: process.stdin }).on('line', () => {
        process.stdout.write(${JSON.stringify(OK_LINE)} + '\\n');
      });
    `));
    const result = await helper.run('/a.jpg', '/a.thumb');
    expect(result).toMatchObject({ ok: true, ocr: 'hi' });
    helper.close();
  });

  it('settles the in-flight request as a failure when the child exits mid-flight', async () => {
    const helper = new ContentPass(fakeHelper(`
      import readline from 'node:readline';
      readline.createInterface({ input: process.stdin }).on('line', () => process.exit(1));
    `));
    const result = await helper.run('/a.jpg', '/a.thumb');
    expect(result.ok).toBe(false);
    helper.close();
  });

  it('fails fast on a run() issued after the child has already exited, instead of hanging', async () => {
    const helper = new ContentPass(fakeHelper('process.exit(0);'));
    // Let the real 'exit' event actually fire before probing the post-death path.
    await new Promise((resolve) => setTimeout(resolve, 200));

    const start = Date.now();
    const result = await Promise.race([
      helper.run('/a.jpg', '/a.thumb'),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('run() hung instead of failing fast')), 1000);
      }),
    ]);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(result.ok).toBe(false);
    helper.close();
  });

  it('times out an unanswered request and kills the child, so later run() calls fail fast too', async () => {
    const helper = new ContentPass(
      fakeHelper(`
        import readline from 'node:readline';
        readline.createInterface({ input: process.stdin }).on('line', () => {}); // never answers
      `),
      50, // short timeout so the test is fast
    );

    const result = await helper.run('/a.jpg', '/a.thumb');
    expect(result.ok).toBe(false);

    // Proves the child was actually killed, not just this one request given up
    // on: a fresh run() must also fail fast rather than queue behind a corpse.
    const start = Date.now();
    const after = await Promise.race([
      helper.run('/b.jpg', '/b.thumb'),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('run() hung after the timeout killed the child')), 1000);
      }),
    ]);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(after.ok).toBe(false);
    helper.close();
  });

  it('settles a request in flight when close() is called, rather than stranding it', async () => {
    const helper = new ContentPass(fakeHelper(`
      import readline from 'node:readline';
      readline.createInterface({ input: process.stdin }).on('line', () => {}); // never answers
    `));
    const pending = helper.run('/a.jpg', '/a.thumb');
    helper.close();
    const result = await pending;
    expect(result.ok).toBe(false);
  });
});
