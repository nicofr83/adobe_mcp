import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingestHtml, readHtml, splitParagraphs, webPages } from './html.ts';
import { openDocumentStore } from './store.ts';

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

  it('breaks a paragraph before a heading, even glued to the prior sentence', () => {
    // FrontPage headers sit directly after the preceding text with no closing
    // tag between them — the source runs "...manoeuvrer.<h2>EQUIPEMENT...".
    // Only the opening <h2> can mark that boundary.
    const p = path.join(dir, 'd.htm');
    fs.writeFileSync(p, '<p>Fin de la phrase.<h2>TITRE DE SECTION</h2><p>Suite.</p>', 'latin1');
    const paragraphs = splitParagraphs(readHtml(p));
    expect(paragraphs).toEqual(['Fin de la phrase.', 'TITRE DE SECTION', 'Suite.']);
  });

  it('breaks each list item into its own paragraph', () => {
    const p = path.join(dir, 'e.htm');
    fs.writeFileSync(
      p,
      '<p>Avant.</p><ul><li>Un</li><li>Deux</li><li>Trois</li></ul><p>Apr&egrave;s.</p>',
      'latin1',
    );
    const paragraphs = splitParagraphs(readHtml(p));
    expect(paragraphs).toEqual(['Avant.', 'Un', 'Deux', 'Trois', 'Après.']);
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

  it('drops the "back to top" boilerplate, which repeats across pages', () => {
    // <Retour en haut de page> is a page-internal anchor link, not narrative
    // text; several pages in this corpus repeat it multiple times.
    const text = 'Le vrai texte du récit.\n\n<Retour en haut de page>\n\nLa suite du récit.';
    expect(splitParagraphs(text)).toEqual(['Le vrai texte du récit.', 'La suite du récit.']);
  });
});

describe('ingestHtml', () => {
  it('removes stale passages when a re-ingest produces fewer paragraphs', () => {
    // putPassage only upserts; a re-ingest that yields fewer paragraphs than
    // the previous run (a filter rule tightened, a boilerplate line dropped)
    // must not leave the previous run's tail behind under stale ids.
    const htmlPath = path.join(dir, 'f.htm');
    const dbPath = path.join(dir, 'documents.db');
    const source = { id: 'web/test', title: 'Test', filePath: htmlPath, relPath: 'web_site/1999/f.htm' };
    const db = openDocumentStore(dbPath);

    fs.writeFileSync(htmlPath, '<p>Un.</p><p>Deux.</p><p>Trois.</p>', 'latin1');
    expect(ingestHtml(db, source)).toBe(3);

    fs.writeFileSync(htmlPath, '<p>Un seul.</p>', 'latin1');
    expect(ingestHtml(db, source)).toBe(1);

    const rows = db.prepare('SELECT id FROM passages WHERE documentId = ?').all('web/test');
    expect(rows).toEqual([{ id: 'web/test/001' }]);
    db.close();
  });
});

describe('webPages', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-pages-'));
    const write = (rel: string, body: string): void => {
      fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), body, 'latin1');
    };
    write('1999/Caraibe.htm', '<html><title>Caraibes</title><p>Texte</p></html>');
    write('2003/2003_gal_1.htm', '<html><title>Bienvenue !</title><p>Floride</p></html>');
    write('Astro/eclipse.htm', '<html><title>Eclipse</title></html>');
    write('_themes/junk.htm', '<html><title>Theme</title></html>');
    write('2005/_derived/thumb.htm', '<html><title>Thumb</title></html>');
    write('images/photo.jpg', 'not html');
  });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  it('finds the content pages and leaves FrontPage plumbing out', () => {
    expect(webPages(root).map((p) => p.rel)).toEqual([
      '1999/Caraibe.htm', '2003/2003_gal_1.htm',
    ]);
  });

  it('skips Astro, which is a different subject from the family record', () => {
    expect(webPages(root).some((p) => p.rel.startsWith('Astro/'))).toBe(false);
  });

  it('ids a page by its path, so two galleries never collide', () => {
    expect(webPages(root)[1]?.id).toBe('web/2003/2003_gal_1');
  });

  it('takes the page title, and falls back to the file name when it says nothing', () => {
    // Every FrontPage gallery in 2003 is titled "Bienvenue !".
    expect(webPages(root)[0]?.title).toBe('Caraibes');
    expect(webPages(root)[1]?.title).toBe('2003_gal_1');
  });
});
