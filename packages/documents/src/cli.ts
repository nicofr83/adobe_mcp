#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { dropOutlierFixes } from './logbook.ts';
import { refreshProseSpans } from './spans.ts';
import { loadConfig, paths } from './config.ts';
import { ingestHtml, webPages } from './html.ts';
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


function ingestWeb(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  const root = path.join(paths.scans(config), 'web_site');
  try {
    // The six voyage narratives used to be listed by hand under ids like
    // `web/funfun1`; every page is discovered now and keyed by its path, so the
    // hand-listed six would otherwise survive as duplicates of themselves.
    const legacy = db.prepare(
      "SELECT id FROM documents WHERE kind = 'html' AND id NOT LIKE 'web/%/%'",
    ).all() as { id: string }[];
    for (const doc of legacy) {
      db.prepare('DELETE FROM passages WHERE documentId = ?').run(doc.id);
      db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
    }

    const pages = webPages(root);
    let total = 0;
    for (const page of pages) {
      const count = ingestHtml(db, {
        id: page.id, title: page.title,
        filePath: path.join(root, page.rel), relPath: `web_site/${page.rel}`,
      });
      total += count;
      process.stdout.write(`${page.id}: ${count} passages\n`);
    }
    process.stdout.write(`\n${total} passages from ${pages.length} pages\n`);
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
  const mod = process.argv.indexOf('--model');
  const model = mod === -1 ? undefined : process.argv[mod + 1];
  try {
    let pages = pendingPages(db, mode, force, documentId);
    if (only !== -1) {
      // A suffix match, so `--page 24` needs `--doc` to be unambiguous: both
      // documents have a page 24.
      const wanted = process.argv[only + 1];
      pages = pages.filter((p) => p.id.endsWith(`p${String(wanted).padStart(3, '0')}`));
    }
    const scope = documentId === undefined ? '' : ` of ${documentId}`;
    const how = model === undefined ? '' : ` with ${model}`;
    process.stdout.write(`${pages.length} pages${scope} to ${mode}${how}\n`);

    let stored = 0, failed = 0;
    const allFlags: string[] = [];
    for (const page of pages) {
      const out = await transcribeOne(db, page, {
        mode, imagesRoot,
        ...(effort === undefined ? {} : { effort }),
        ...(model === undefined ? {} : { model }),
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

    // After every page, never during: a fix is judged by the two around it and
    // those are on other sheets, so the whole book has to be back in the table
    // before any of it can be weighed.
    const withdrawn = dropOutlierFixes(db, documentId);
    if (withdrawn.length > 0) {
      process.stdout.write(
        `${withdrawn.length} positions withdrawn as unreachable: ${withdrawn.join(', ')}\n`,
      );
    }

    // Every paged document that is not the logbook. The logbook excludes itself
    // by having log_entries: its spans come from those, and carry positions with
    // them, which a pass over passages would overwrite with nothing.
    //
    // The test is on the DOCUMENT, not the page. Asking whether *this page* has
    // entries swept in the logbook's own prose-only sheets and rewrote their
    // spans from passages, throwing away the fixes beside them.
    const prose = db.prepare(
      `SELECT DISTINCT p.documentId FROM pages p
        WHERE (@documentId IS NULL OR p.documentId = @documentId)
          AND NOT EXISTS (
            SELECT 1 FROM log_entries l JOIN pages q ON q.id = l.pageId
             WHERE q.documentId = p.documentId)
          AND EXISTS (SELECT 1 FROM passages s WHERE s.pageId = p.id)
        ORDER BY p.documentId`,
    ).all({ documentId: documentId ?? null }) as { documentId: string }[];
    for (const d of prose) {
      const counts = refreshProseSpans(db, d.documentId);
      process.stdout.write(
        `${d.documentId}: ${counts.dated} pages dated by their own text, ` +
        `${counts.carried} carried from the page before\n`,
      );
    }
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
    '  transcribe | parse-log [--doc <id>] [--page <n>] [--model <id>] [--effort <level>] [--force]\n' +
    '  reparse [--doc <id>] [--mode prose|table]   re-reads stored replies, no API calls\n');
  process.exitCode = 1;
}
