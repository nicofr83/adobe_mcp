import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { putDocument, putPassage } from './store.ts';
import { sha256File } from './hash.ts';

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â',
  ccedil: 'ç', ugrave: 'ù', ucirc: 'û', icirc: 'î', ocirc: 'ô',
  euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', deg: '°', laquo: '«', raquo: '»',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/gu, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/giu, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/giu, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

/**
 * Reads a FrontPage page as text.
 *
 * **cp1252, never latin-1.** No page declares a charset. In latin-1 the
 * typographic apostrophe (byte 0x92) decodes to a C1 control character and
 * disappears on output — `d’un cyclone` silently becomes `dun cyclone`, and the
 * result reads plausibly enough to pass an eyeball check.
 */
export function readHtml(filePath: string): string {
  const raw = new TextDecoder('windows-1252').decode(fs.readFileSync(filePath));
  const stripped = raw
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<br\s*\/?>/giu, '\n')
    // Closing tags mark a break, but a FrontPage heading or list item often has
    // no closing tag before it — the prior sentence runs straight into
    // "<h2>TITRE</h2>" or "<li>Item" with nothing to catch on the way in. The
    // opening tags need the same break rule as the closing ones.
    .replace(/<(h[1-6]|li|ul|ol)\b[^>]*>/giu, '\n\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|ul|ol)>/giu, '\n\n')
    .replace(/<[^>]+>/gu, ' ');
  return decodeEntities(stripped)
    .replace(/[ \t ]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .trim();
}

// The text-crumb nav bar ("Accueil | 1958-1998 | ...") never appears in this
// corpus — these six pages use FrontPage image buttons instead, whose labels
// live in alt attributes that tag-stripping already discards. Kept for any
// page ingested later that does carry this bar; BACK_TO_TOP carries the
// weight for the current corpus.
const NAV = /Accueil\s*\|/u;

/** The "back to top" anchor link every page repeats, not narrative text. */
const BACK_TO_TOP = /^<Retour en haut de page>$/u;

/** A paragraph is a run of lines between blank lines, rewrapped to one line. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/u)
    .map((p) => p.replace(/\n/gu, ' ').replace(/ {2,}/gu, ' ').trim())
    .filter((p) => p.length > 0 && !NAV.test(p) && !BACK_TO_TOP.test(p));
}

export interface HtmlSource {
  readonly id: string;
  readonly title: string;
  readonly filePath: string;
  readonly relPath: string;
}

/** Typed prose needs no transcription, so it lands `reviewed` straight away. */
export function ingestHtml(db: Database.Database, source: HtmlSource): number {
  const paragraphs = splitParagraphs(readHtml(source.filePath));
  const run = db.transaction(() => {
    putDocument(db, {
      id: source.id, kind: 'html', title: source.title,
      author: 'Nicolas CUVILLIER', sourcePath: source.relPath,
      pageCount: null, sha256: sha256File(source.filePath),
    });
    // putPassage only upserts. A re-ingest that splits into fewer paragraphs
    // than before — a filter rule tightened, say — must not leave the tail of
    // the previous run's passages behind under stale ids.
    db.prepare('DELETE FROM passages WHERE documentId = @documentId AND ordinal > @lastOrdinal')
      .run({ documentId: source.id, lastOrdinal: paragraphs.length });
    paragraphs.forEach((text, i) => {
      putPassage(db, {
        id: `${source.id}/${String(i + 1).padStart(3, '0')}`,
        documentId: source.id, pageId: null, ordinal: i + 1,
        text, confidence: 'reviewed',
      });
    });
  });
  run();
  return paragraphs.length;
}

/**
 * Titles FrontPage gave every page it generated. They name nothing.
 */
const EMPTY_TITLES = new Set(['bienvenue !', 'bienvenue', 'nouvelle page 1', 'sans titre', '']);

/** Astronomy. A different subject from the family's own record, and 5 pages of it. */
const NOT_THE_RECORD = 'Astro/';

export interface WebPage {
  /** `web/2003/2003_gal_1` — the path, so two galleries never collide. */
  readonly id: string;
  readonly title: string;
  /** Relative to the site root, as stored in `documents.sourcePath`. */
  readonly rel: string;
}

/**
 * The site's content pages.
 *
 * 790 HTML files sit under the dump; 61 of them are pages someone wrote. The
 * rest is FrontPage plumbing — themes, derived thumbnails, borders — which
 * lives in directories prefixed with an underscore.
 */
export function webPages(root: string): WebPage[] {
  const all = fs.readdirSync(root, { recursive: true, encoding: 'utf8' });
  return all
    .filter((rel) => /\.html?$/iu.test(rel))
    .map((rel) => rel.split(path.sep).join('/'))
    .filter((rel) => !rel.split('/').some((seg) => seg.startsWith('_')))
    .filter((rel) => !rel.startsWith(NOT_THE_RECORD))
    .sort()
    .map((rel) => {
      const raw = new TextDecoder('windows-1252').decode(fs.readFileSync(path.join(root, rel)));
      const tag = /<title>([\s\S]*?)<\/title>/iu.exec(raw)?.[1]?.trim() ?? '';
      const stem = path.basename(rel).replace(/\.html?$/iu, '');
      return {
        id: `web/${rel.replace(/\.html?$/iu, '')}`,
        title: EMPTY_TITLES.has(tag.toLowerCase()) ? stem : tag,
        rel,
      };
    });
}
