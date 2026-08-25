import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendAnnotation, readAnnotations, type Annotation } from './annotations.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const correction: Annotation = {
  id: 'ann_0001', at: '2026-08-25T14:02:11Z', kind: 'correction',
  target: { type: 'log_entry', id: 'logbook/p024/001' },
  field: 'rawPosition', value: '14.25N 41.55W', was: '14.2SN 41.55W',
  note: 'S majuscule lu pour un 5',
};

describe('readAnnotations', () => {
  it('reads every jsonl file in the directory, in filename order', () => {
    fs.writeFileSync(path.join(dir, 'b.jsonl'), `${JSON.stringify({ ...correction, id: 'ann_0002' })}\n`);
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(correction)}\n`);
    expect(readAnnotations(dir).map((a) => a.id)).toEqual(['ann_0001', 'ann_0002']);
  });

  it('ignores blank lines, which a hand-edited file will grow', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `\n${JSON.stringify(correction)}\n\n`);
    expect(readAnnotations(dir)).toHaveLength(1);
  });

  it('returns nothing when the directory does not exist yet', () => {
    expect(readAnnotations(path.join(dir, 'nope'))).toEqual([]);
  });

  it('names the file and line of a malformed entry rather than skipping it', () => {
    // This directory is the only irreplaceable data in the system. A line that
    // will not parse is a person's lost work, not noise to drop quietly.
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(correction)}\n{oops\n`);
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:2/u);
  });

  it('rejects an unknown kind, so a typo cannot become a silent no-op', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, kind: 'corection' }));
    expect(() => readAnnotations(dir)).toThrow(/corection/u);
  });
});

describe('appendAnnotation', () => {
  it('appends without rewriting what is already there', () => {
    appendAnnotation(dir, correction);
    appendAnnotation(dir, { ...correction, id: 'ann_0002' });
    const lines = fs.readFileSync(path.join(dir, 'annotations.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string).id).toBe('ann_0001');
  });

  it('refuses to reuse an id', () => {
    appendAnnotation(dir, correction);
    expect(() => appendAnnotation(dir, correction)).toThrow(/ann_0001/u);
  });
});
