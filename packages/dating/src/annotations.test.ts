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

  it('names the line of a bare null, which parses as JSON but is no record', () => {
    // Valid JSON, not an annotation. Without the guard the first field access
    // throws a TypeError naming neither the file nor the line, which is useless
    // to the person hand-editing the file.
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(correction)}\nnull\n`);
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:2/u);
  });

  it('rejects an unknown kind, so a typo cannot become a silent no-op', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, kind: 'corection' }));
    expect(() => readAnnotations(dir)).toThrow(/corection/u);
  });

  it('rejects an unknown target type, so a typo cannot target nothing', () => {
    fs.writeFileSync(
      path.join(dir, 'a.jsonl'),
      JSON.stringify({ ...correction, target: { ...correction.target, type: 'pasage' } }),
    );
    expect(() => readAnnotations(dir)).toThrow(/pasage/u);
  });

  it('rejects an empty id', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, id: '' }));
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:1.*id/iu);
  });

  it('rejects a missing target', () => {
    const { target, ...rest } = correction;
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify(rest));
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:1.*target/iu);
  });

  it('accepts target.id 0, a valid row id that a truthiness check would drop', () => {
    fs.writeFileSync(
      path.join(dir, 'a.jsonl'),
      JSON.stringify({ ...correction, target: { ...correction.target, id: 0 } }),
    );
    expect(readAnnotations(dir)).toHaveLength(1);
  });

  it('accepts value: null and value: false, legitimate corrected values', () => {
    fs.writeFileSync(
      path.join(dir, 'a.jsonl'),
      `${JSON.stringify({ ...correction, id: 'ann_null', value: null })}\n` +
        `${JSON.stringify({ ...correction, id: 'ann_false', value: false })}\n`,
    );
    expect(readAnnotations(dir)).toHaveLength(2);
  });

  it('rejects a non-string field when present', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, field: 123 }));
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:1.*field/iu);
  });

  it('rejects a non-string note when present', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, note: 123 }));
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:1.*note/iu);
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

describe('an album as a target', () => {
  it('accepts a hand-chosen stay written against the album it settles', () => {
    // The ambiguity `several-visits` reports is the album's, not any one
    // photograph's: the boat called at Venezuela twice and this album is one of
    // the two calls. Writing the same choice onto a hundred and ten photo
    // targets would say the same thing a hundred and ten times and lose what it
    // was actually a decision about.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'annotations-album-'));
    try {
      const chosen: Annotation = {
        id: 'a1', at: '2026-08-28T12:00:00Z', kind: 'dating',
        target: { type: 'album', id: '2000-2001/2001-06 Venezuela 3' },
        value: { from: '2001-05-31', to: '2001-10-19' },
      };
      appendAnnotation(dir, chosen);
      expect(readAnnotations(dir)).toEqual([chosen]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
