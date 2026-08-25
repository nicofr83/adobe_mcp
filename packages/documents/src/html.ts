import fs from 'node:fs';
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
    .replace(/<\/(p|div|tr|h[1-6])>/giu, '\n\n')
    .replace(/<[^>]+>/gu, ' ');
  return decodeEntities(stripped)
    .replace(/[ \t ]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .trim();
}

/** The nav bar every page repeats, which is a table of contents, not prose. */
const NAV = /Accueil\s*\|/u;

/** A paragraph is a run of lines between blank lines, rewrapped to one line. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/u)
    .map((p) => p.replace(/\n/gu, ' ').replace(/ {2,}/gu, ' ').trim())
    .filter((p) => p.length > 0 && !NAV.test(p));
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
