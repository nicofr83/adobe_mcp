#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { loadConfig, paths } from './config.ts';
import { ingestHtml } from './html.ts';
import { ingestPages } from './pdf.ts';
import { openDocumentStore, putDocument } from './store.ts';
import { sha256File } from './hash.ts';
import { applyReply, pendingPages, storedReply, transcribeOne, type Mode } from './transcribe.ts';
import type { Effort } from './vision.ts';

/** The scanned documents, and where their images landed. */
const SCANNED = [
  {
    id: 'logbook', slug: 'journal-de-bord', title: 'Journal du bord',
    pdf: 'journal de bord/FunFun-j de bord.pdf',
  },
  {
    id: 'ma-vie', slug: 'ma-vie', title: 'Ma vie',
    pdf: 'ma vie/FunFun ma vie.pdf',
  },
] as const;

function extractPages(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    for (const doc of SCANNED) {
      const pdfPath = path.join(paths.scans(config), doc.pdf);
      const manifest = path.join(paths.pageImages(config), doc.slug, 'pages.json');
      putDocument(db, {
        id: doc.id, kind: 'handwritten', title: doc.title, author: null,
        sourcePath: doc.pdf, pageCount: null, sha256: sha256File(pdfPath),
      });
      const n = ingestPages(db, doc.id, manifest);
      db.prepare('UPDATE documents SET pageCount = ? WHERE id = ?').run(n, doc.id);
      process.stdout.write(`${doc.id}: ${n} pages\n`);
    }
  } finally {
    db.close();
  }
}

/** The six narrative pages under docs/web_site/1999/, in voyage order. */
const NARRATIVES = [
  { id: 'web/funfun1', title: 'Funiculi Funicula', rel: 'web_site/1999/funfun1.htm' },
  { id: 'web/transat', title: 'La Transat', rel: 'web_site/1999/Transat.htm' },
  { id: 'web/caraibe', title: 'Caraïbes', rel: 'web_site/1999/Caraibe.htm' },
  { id: 'web/trinidad', title: 'Vers Trinidad', rel: 'web_site/1999/VersTrinidad.htm' },
  { id: 'web/venez01', title: 'Venezuela 1', rel: 'web_site/1999/Venez01.htm' },
  { id: 'web/venez02', title: 'Venezuela 2', rel: 'web_site/1999/Venez02.htm' },
] as const;

function ingestWeb(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    let total = 0;
    for (const n of NARRATIVES) {
      const filePath = path.join(paths.scans(config), n.rel);
      const count = ingestHtml(db, { id: n.id, title: n.title, filePath, relPath: n.rel });
      process.stdout.write(`${n.id}: ${count} passages\n`);
      total += count;
    }
    process.stdout.write(`${total} passages from ${NARRATIVES.length} narratives\n`);
  } finally {
    db.close();
  }
}

async function runTranscribe(mode: Mode): Promise<void> {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  const imagesRoot = paths.pageImages(config);
  const force = process.argv.includes('--force');
  const only = process.argv.indexOf('--page');
  const doc = process.argv.indexOf('--doc');
  const documentId = doc === -1 ? undefined : process.argv[doc + 1];
  const eff = process.argv.indexOf('--effort');
  const effort = eff === -1 ? undefined : process.argv[eff + 1] as Effort;
  try {
    let pages = pendingPages(db, mode, force, documentId);
    if (only !== -1) {
      // A suffix match, so `--page 24` needs `--doc` to be unambiguous: both
      // documents have a page 24.
      const wanted = process.argv[only + 1];
      pages = pages.filter((p) => p.id.endsWith(`p${String(wanted).padStart(3, '0')}`));
    }
    const scope = documentId === undefined ? '' : ` of ${documentId}`;
    process.stdout.write(`${pages.length} pages${scope} to ${mode}\n`);

    let stored = 0, failed = 0;
    const allFlags: string[] = [];
    for (const page of pages) {
      const out = await transcribeOne(db, page, {
        mode, imagesRoot, ...(effort === undefined ? {} : { effort }),
      });
      stored += out.stored;
      if (out.error !== undefined) {
        failed += 1;
        process.stdout.write(`  ${page.id}: FAILED ${out.error}\n`);
        continue;
      }
      const gaps = out.illegible > 0 ? `, ${out.illegible} illegible` : '';
      process.stdout.write(`  ${page.id}: ${out.stored} stored${gaps}\n`);
      for (const f of out.flags) {
        allFlags.push(`${f.fromId} -> ${f.toId}: ${f.km.toFixed(0)} km in ${f.hours.toFixed(1)} h = ${f.knots.toFixed(1)} kn`);
      }
    }
    process.stdout.write(`\n${stored} rows stored, ${failed} pages failed\n`);
    if (allFlags.length > 0) {
      // These need a person: the same signal comes from a misread digit, a
      // skipped row and a misread time, and only a reader of the page can tell.
      process.stdout.write(`\n${allFlags.length} fixes need checking against the page:\n`);
      for (const f of allFlags) process.stdout.write(`  ${f}\n`);
    }
    if (failed > 0) process.exitCode = 1;
  } finally {
    db.close();
  }
}

/**
 * Re-reads every stored reply with the current parser. No API calls, no cost.
 *
 * The parser has been wrong three times where the model was right, and each
 * time the page had already been paid for. This is the command that makes the
 * next parser fix free.
 */
function reparse(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  const doc = process.argv.indexOf('--doc');
  const documentId = doc === -1 ? undefined : process.argv[doc + 1];
  const modeArg = process.argv.indexOf('--mode');
  const wanted = modeArg === -1 ? undefined : process.argv[modeArg + 1] as Mode;
  try {
    const replies = db.prepare(
      `SELECT r.pageId, r.mode FROM page_replies r JOIN pages p ON p.id = r.pageId
        WHERE (@documentId IS NULL OR p.documentId = @documentId)
          AND (@mode IS NULL OR r.mode = @mode)
        ORDER BY p.documentId, p.ordinal, r.mode`,
    ).all({ documentId: documentId ?? null, mode: wanted ?? null }) as
      { pageId: string; mode: Mode }[];
    process.stdout.write(`${replies.length} stored replies to re-read\n`);

    let stored = 0, failed = 0;
    for (const r of replies) {
      const reply = storedReply(db, r.pageId, r.mode);
      if (reply === null) continue;
      const out = applyReply(db, r.pageId, r.mode, reply);
      if (out.error !== undefined) {
        failed += 1;
        process.stdout.write(`  ${r.pageId} ${r.mode}: FAILED ${out.error}\n`);
        continue;
      }
      stored += out.stored;
      process.stdout.write(`  ${r.pageId} ${r.mode}: ${out.stored}\n`);
    }
    process.stdout.write(`\n${stored} rows stored, ${failed} replies failed\n`);
  } finally {
    db.close();
  }
}

const command = process.argv[2];
if (command === 'extract-pages') extractPages();
else if (command === 'ingest-web') ingestWeb();
else if (command === 'transcribe') await runTranscribe('prose');
else if (command === 'parse-log') await runTranscribe('table');
else if (command === 'reparse') reparse();
else {
  process.stderr.write('usage: cli.ts extract-pages | ingest-web | transcribe | parse-log | reparse\n' +
    '  transcribe | parse-log [--doc <id>] [--page <n>] [--effort <level>] [--force]\n' +
    '  reparse [--doc <id>] [--mode prose|table]   re-reads stored replies, no API calls\n');
  process.exitCode = 1;
}
