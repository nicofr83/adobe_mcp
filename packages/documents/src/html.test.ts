import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readHtml, splitParagraphs } from './html.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'html-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('readHtml', () => {
  it('decodes cp1252, so a typographic apostrophe survives', () => {
    // The site declares no charset. Read as latin-1, byte 0x92 becomes a control
    // character and vanishes: "d'un cyclone" reads "dun cyclone". The text still
    // looks fine, which is what makes the mistake survive a casual check.
    const p = path.join(dir, 'a.htm');
    fs.writeFileSync(p, Buffer.from([
      ...Buffer.from('<html><body><p>le nom d', 'latin1'),
      0x92,
      ...Buffer.from('un cyclone</p></body></html>', 'latin1'),
    ]));
    expect(readHtml(p)).toContain('le nom d’un cyclone');
  });

  it('strips tags, script and style but keeps the words', () => {
    const p = path.join(dir, 'b.htm');
    fs.writeFileSync(p, '<html><head><style>p{color:red}</style></head>' +
      '<body><script>var x=1</script><p>Bonjour</p><p>Au revoir</p></body></html>', 'latin1');
    const text = readHtml(p);
    expect(text).toContain('Bonjour');
    expect(text).toContain('Au revoir');
    expect(text).not.toContain('color');
    expect(text).not.toContain('var x');
  });

  it('resolves html entities', () => {
    const p = path.join(dir, 'c.htm');
    fs.writeFileSync(p, '<p>rest&eacute;s &agrave; Trinidad &amp; Tobago</p>', 'latin1');
    expect(readHtml(p)).toContain('restés à Trinidad & Tobago');
  });
});

describe('splitParagraphs', () => {
  it('splits on blank lines and drops empties', () => {
    expect(splitParagraphs('un\n\ndeux\n\n\n\ntrois\n\n')).toEqual(['un', 'deux', 'trois']);
  });

  it('keeps a paragraph whole even when it wraps', () => {
    expect(splitParagraphs('une phrase\nqui continue\n\nautre')).toEqual([
      'une phrase qui continue', 'autre',
    ]);
  });

  it('drops navigation crumbs, which every FrontPage page repeats', () => {
    // Every page ends with the same nav bar; ingesting it would put the whole
    // site's table of contents into eleven passages.
    const text = 'Le vrai texte du récit.\n\nAccueil | 1958-1998 | 1998-1999 | Photos | Favoris';
    expect(splitParagraphs(text)).toEqual(['Le vrai texte du récit.']);
  });
});
